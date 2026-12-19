import type { Faq, Role } from "../domain/types.js";

/** Internal FAQs (retention discounts, escalation SLA...) are for coaches only. Unknown audiences fail closed. */
export function faqVisibleTo(faq: Faq, role: Role): boolean {
  if (faq.audience === "all" && faq.category !== "internal") return true;
  if (faq.audience === "internal" || faq.category === "internal") return role === "coach";
  return false;
}
