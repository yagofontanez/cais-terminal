/** Copies on click, and says so in the button for a moment. */
export function copies(button: HTMLButtonElement, text: () => string) {
  const label = button.textContent;
  button.addEventListener("click", async () => {
    button.textContent = await navigator.clipboard.writeText(text()).then(() => "Copiado", () => "Não deu para copiar");
    setTimeout(() => (button.textContent = label), 2000);
  });
}
