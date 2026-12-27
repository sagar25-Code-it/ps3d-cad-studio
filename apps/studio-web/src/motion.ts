/**
 * How a scroll that script asks for should move. The style sheets switch animation off for anyone who has asked their system for less
 * motion, but `scrollIntoView({ behavior: "smooth" })` is not reached by any style rule, so the choice has to be made here.
 */
export function scrollMotion(): ScrollBehavior {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}
