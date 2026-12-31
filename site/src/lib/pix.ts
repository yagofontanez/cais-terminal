/** The key that receives the coffees: a CNPJ, only its digits. */
export const PIX = { key: "57162203000100", shown: "57.162.203/0001-00", name: "YAGO FONTANEZ", city: "BRASIL" };

const field = (id: string, value: string) => id + String(value.length).padStart(2, "0") + value;

/** CRC-16/CCITT-FALSE, which banks use to check the code. */
function crc(text: string) {
  let sum = 0xffff;
  for (const char of text) {
    sum ^= char.charCodeAt(0) << 8;
    for (let bit = 0; bit < 8; bit++) sum = (sum & 0x8000 ? (sum << 1) ^ 0x1021 : sum << 1) & 0xffff;
  }
  return sum.toString(16).toUpperCase().padStart(4, "0");
}

/** The "copia e cola" of a Pix without a value: who pays chooses how much. */
export function pixCode({ key, name, city } = PIX) {
  const code = [
    field("00", "01"),
    field("26", field("00", "br.gov.bcb.pix") + field("01", key)),
    field("52", "0000"), field("53", "986"), field("58", "BR"),
    field("59", name), field("60", city),
    field("62", field("05", "***")),
    "6304",
  ].join("");
  return code + crc(code);
}
