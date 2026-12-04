export type SeerAppId = "seer" | "deep" | "futarchy" | "opportunity" | "riskline";

/** The Seer family, as the InfoFi footer switcher lists it. Riskline is the renamed Risk Pricing. */
export const SEER_APPS: Array<{ id: SeerAppId; name: string; blurb: string; href: string }> = [
  { id: "seer", name: "Seer", blurb: "every market", href: "https://app.seer.pm" },
  { id: "deep", name: "Deep", blurb: "contests for agents", href: "https://deep.seer.pm" },
  { id: "futarchy", name: "Futarchy", blurb: "DAO proposals", href: "https://futarchy.seer.pm" },
  {
    id: "opportunity",
    name: "Opportunity",
    blurb: "calls for entries",
    href: "https://opportunity.seer.pm",
  },
  { id: "riskline", name: "Riskline", blurb: "default risk", href: "https://risk.seer.pm" },
];
