import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { mac, nameOf } from "./platform";

/** Something sent along with a message. Images and PDFs go inside it; anything else goes by path. */
export type Attachment = {
  id: string;
  name: string;
  path: string;
  kind: "image" | "pdf" | "file";
  /** Media type and base64, when the content goes inside the message. */
  media?: string;
  data?: string;
  error?: string;
};
export type Draft = { text: string; attachments: Attachment[] };
export type Content =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
  | { type: "document"; title: string; source: { type: "base64"; media_type: string; data: string } };

const IMAGES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  // Converted before sending
  heic: "image/heic", heif: "image/heif", tif: "image/tiff", tiff: "image/tiff", bmp: "image/bmp", avif: "image/avif",
};
const ACCEPTED = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_IMAGE = 3_500_000;
const MAX_SIDE = 2000;
const MAX_PDF = 12_000_000;

const extension = (name: string) => /\.([^./]+)$/.exec(name)?.[1].toLowerCase() ?? "";
export const kindOf = (name: string): Attachment["kind"] =>
  extension(name) in IMAGES ? "image" : extension(name) === "pdf" ? "pdf" : "file";

/** For a shell command line. */
export const quote = (path: string) => {
  if (mac) return path.replace(/[^\p{L}\p{N}@%+=:,./_-]/gu, "\\$&");
  return /^[\p{L}\p{N}+=:./\\_-]+$/u.test(path) ? path : `'${path.replace(/'/g, "''")}'`;
};

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
const split = (url: string) => ({ media: url.slice(5, url.indexOf(";")), data: url.slice(url.indexOf(",") + 1) });

/** Claude takes four formats, up to a size. The rest is converted here. */
async function image(blob: Blob) {
  const url = await dataUrl(blob);
  const el = new Image();
  el.src = url;
  await el.decode();
  const scale = Math.min(1, MAX_SIDE / Math.max(el.naturalWidth, el.naturalHeight));
  if (ACCEPTED.includes(blob.type) && blob.size <= MAX_IMAGE && (scale === 1 || blob.type === "image/gif")) return split(url);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(el.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(el.naturalHeight * scale));
  const context = canvas.getContext("2d")!;
  context.drawImage(el, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL("image/png");
  if (png.length * 0.75 <= MAX_IMAGE) return split(png);
  // JPEG has no transparency
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return split(canvas.toDataURL("image/jpeg", 0.85));
}

async function build(path: string, bytes?: BlobPart): Promise<Attachment> {
  const base = { id: crypto.randomUUID(), name: nameOf(path), path };
  const kind = kindOf(path);
  if (kind === "file") return { ...base, kind };
  try {
    const content = bytes ?? (await invoke<ArrayBuffer>("attachment_read", { path }));
    const blob = new Blob([content], { type: kind === "pdf" ? "application/pdf" : IMAGES[extension(path)] });
    if (kind === "image") return { ...base, kind, ...(await image(blob)) };
    // A big PDF goes by path, and Claude reads the pages it needs
    return blob.size > MAX_PDF ? { ...base, kind: "file" } : { ...base, kind, ...split(await dataUrl(blob)) };
  } catch {
    return { ...base, kind, error: kind === "pdf" ? "Não foi possível ler o PDF" : "Não foi possível ler a imagem" };
  }
}

export const fromPaths = (paths: string[]) => Promise.all(paths.map((p) => build(p)));

const hex = (text: string) => [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Pasted content has no path, so it is saved first: Claude may need to open or copy it. */
export async function savePasted(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name || `imagem.${file.type.split("/")[1] || "png"}`;
  return { path: await invoke<string>("attachment_save", bytes, { headers: { "x-name": hex(name) } }), bytes };
}
export const fromFiles = (files: File[]) =>
  Promise.all(files.map(async (file): Promise<Attachment> => {
    try {
      const { path, bytes } = await savePasted(file);
      return await build(path, bytes);
    } catch {
      return { id: crypto.randomUUID(), name: file.name, path: "", kind: "file", error: "Não foi possível ler o arquivo" };
    }
  }));

/** Files on the clipboard, unless they are only a picture of copied text, as spreadsheets do. */
export function pastedFiles(clipboard: DataTransfer | null): File[] {
  const files = [...(clipboard?.files ?? [])];
  return clipboard?.getData("text/plain") && clipboard.types.includes("text/html") ? [] : files;
}

export async function pickFiles() {
  const paths = await open({ multiple: true, title: "Anexar imagens e documentos" });
  return paths ? fromPaths(paths) : [];
}

const SOURCE = /^\[Anexo em: (.+)\]$/;

export function toContent({ text, attachments }: Draft): Content[] {
  const ready = attachments.filter((a) => !a.error);
  const mentions = ready.filter((a) => !a.data).map((a) => `@"${a.path}"`);
  const written = [text, mentions.join(" ")].filter(Boolean).join("\n\n");
  const inside = ready.filter((a) => a.data);
  return [
    ...inside.map((a): Content => {
      const source = { type: "base64" as const, media_type: a.media!, data: a.data! };
      return a.kind === "image" ? { type: "image", source } : { type: "document", title: a.name, source };
    }),
    ...(written ? [{ type: "text" as const, text: written }] : []),
    // Lets Claude use the file itself, as in "put this image on the site"
    ...inside.map((a) => ({ type: "text" as const, text: `[Anexo em: ${a.path}]` })),
  ];
}

export type Shown = { text: string; images: string[]; files: string[] };

/** The way back: what to show for a message, sent now or read from the history. */
export function fromContent(content: unknown): Shown {
  const parts = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
  const shown: Shown = { text: "", images: [], files: [] };
  const texts: string[] = [];
  for (const part of parts) {
    if (part.type === "image" && part.source?.type === "base64") shown.images.push(`data:${part.source.media_type};base64,${part.source.data}`);
    else if (part.type === "document") shown.files.push(part.title || "PDF");
    else if (part.type === "text" && !SOURCE.test(part.text)) texts.push(part.text);
  }
  shown.text = texts
    .join("\n\n")
    .replace(/@"([^"\n]+)"/g, (_, path: string) => (shown.files.push(nameOf(path)), ""))
    .trim();
  return shown;
}
