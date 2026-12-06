/** Privacy helpers for text that is sent to external LLM providers. */
/** Remove e-mail addresses, phone numbers and links before resume text goes to an LLM provider. */
export function redactContacts(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "[link]")
    .replace(/(?:[a-z]{2,3}\.)?(?:linkedin|github)\.com\/\S+/gi, "[link]")
    .replace(/(?<![\w])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{3,5}[\s.-]?\d{3,5}(?:[\s.-]?\d{2,4})?(?![\w])/g, (m) => {
      const digits = m.replace(/\D/g, "").length;
      return digits >= 10 && digits <= 13 ? "[phone]" : m;
    });
}
