// The Writer's quality test set: 20 leads across 8 made-up businesses. Each
// case is chosen to test something an SDR gets wrong under pressure: thin
// proof, a missing first name, a non-English segment, a title that doesn't
// match the segment, a 3-email sequence. Names and companies are invented.
import type { BusinessProfile } from "@/lib/research/profile";
import type { LeadFacts, SegmentBrief } from "@/lib/writer/prompt";

export type EvalCase = {
  id: string;
  business: string;
  language: string;
  steps: number;
  lead: LeadFacts;
  /** What a good email must get right for this case, read by the reviewer. */
  watchFor: string;
};

type Business = { profile: BusinessProfile; segment: SegmentBrief };

const src = (u: string) => u;

export const BUSINESSES: Record<string, Business> = {
  kestrel: {
    profile: {
      companyName: "Kestrel",
      oneLiner: "Scheduling and dispatch software for facilities management firms with field engineers.",
      offers: [{ text: "Scheduling and dispatch for field engineers", source: src("https://kestrel.example/") }, { text: "Mobile app for engineers with job notes and photos", source: src("https://kestrel.example/product") }],
      pricing: [{ text: "Team plan, $39 per engineer a month", source: src("https://kestrel.example/pricing") }],
      buyers: [{ segment: "Facilities management firms", why: "Missed visits cost them contracts." }],
      regions: ["UK"],
      languages: ["English"],
      proof: [{ text: "Brightwell FM cut missed visits by 31%", source: src("https://kestrel.example/customers") }],
      differentiators: [{ text: "Set up in a day without IT", source: src("https://kestrel.example/") }],
      gaps: [],
    },
    segment: {
      name: "UK facilities firms, 20 to 200 engineers, scheduling in spreadsheets",
      description: "Regional FM contractors running planned and reactive maintenance across many client sites.",
      why: "Missed and late visits break SLAs and lose renewals; Brightwell FM cut missed visits by 31%.",
      angle: "Missed visits are a scheduling problem before they're an engineer problem.",
      insight: { pains: ["Missed SLA visits", "Dispatchers juggling spreadsheets and phone calls"], triggers: ["Hiring a dispatcher or planner", "Winning a new multi-site contract"], proofToUse: ["Brightwell FM cut missed visits by 31%", "Team plan, $39 per engineer a month"] },
    },
  },
  ledgerly: {
    profile: {
      companyName: "Ledgerly",
      oneLiner: "Month-end close automation for finance teams at 50 to 500 person companies.",
      offers: [{ text: "Automated bank and card reconciliation", source: src("https://ledgerly.example/") }, { text: "Close checklist with owners and due dates", source: src("https://ledgerly.example/product") }],
      pricing: [],
      buyers: [{ segment: "Finance teams closing in spreadsheets", why: "Close takes 10 or more days." }],
      regions: ["US", "Canada"],
      languages: ["English"],
      proof: [],
      differentiators: [],
      gaps: ["No published prices", "No customer names or results"],
    },
    segment: {
      name: "US controllers at 50 to 500 person companies closing in Excel",
      description: "Lean finance teams of 2 to 6 people at fast-growing companies.",
      why: "Reconciliation eats the first week of every month and audits get harder as they grow.",
      angle: "The first week of every month disappears into reconciliation.",
      insight: { pains: ["Close takes 10 or more days", "Reconciling cards and bank feeds by hand"], triggers: ["Hiring a staff accountant", "Raising a Series B and adding an audit"], proofToUse: [] },
    },
  },
  rosas: {
    profile: {
      companyName: "Rosa's Cakes",
      oneLiner: "Wedding cakes and dessert tables for couples and venues in Leeds.",
      offers: [{ text: "Wedding cakes and dessert tables", source: "answers" }],
      pricing: [],
      buyers: [{ segment: "Wedding venues", why: "They recommend suppliers to every couple." }],
      regions: ["Leeds", "West Yorkshire"],
      languages: ["English"],
      proof: [],
      differentiators: [],
      gaps: ["No prices given", "No customer reviews"],
    },
    segment: {
      name: "Wedding venues with in-house planners near Leeds",
      description: "Country houses and hotels hosting 40 or more weddings a year with a recommended supplier list.",
      why: "Couples ask the venue who to trust for the cake; a reliable supplier reflects well on the venue.",
      angle: "Couples ask the venue who to trust for the cake.",
      insight: { pains: ["Couples ask for cake recommendations every week", "A late cake reflects on the venue"], triggers: ["New season's wedding brochure", "Hiring a wedding coordinator"], proofToUse: ["Wedding cakes and dessert tables"] },
    },
  },
  nordlicht: {
    profile: {
      companyName: "Nordlicht Energie",
      oneLiner: "Solar and battery installations for German Mittelstand manufacturers.",
      offers: [{ text: "Rooftop solar and battery storage for factories", source: src("https://nordlicht.example/") }, { text: "Energy audit before any quote", source: src("https://nordlicht.example/leistungen") }],
      pricing: [],
      buyers: [{ segment: "Manufacturers with large roofs", why: "Energy costs rose sharply." }],
      regions: ["Germany", "Austria"],
      languages: ["German"],
      proof: [{ text: "Over 120 factory roofs installed since 2019", source: src("https://nordlicht.example/referenzen") }],
      differentiators: [{ text: "Fixed price after the audit", source: src("https://nordlicht.example/") }],
      gaps: [],
    },
    segment: {
      name: "German manufacturers with 50 to 500 staff and high energy bills",
      description: "Family-owned metal, plastics and food producers with large flat roofs.",
      why: "Energy is now a top-3 cost line; 120 factory roofs installed since 2019.",
      angle: "Energy has become one of the biggest cost lines on the plant P&L.",
      insight: { pains: ["Energy costs eating margin", "Uncertainty about grid prices"], triggers: ["Expanding a production hall", "New sustainability reporting duties"], proofToUse: ["Over 120 factory roofs installed since 2019", "Fixed price after the audit"] },
    },
  },
  clinicflow: {
    profile: {
      companyName: "ClinicFlow",
      oneLiner: "Online booking and reminder texts for private dental and physio clinics.",
      offers: [{ text: "Online booking that syncs with the clinic calendar", source: src("https://clinicflow.example/") }, { text: "Text reminders that cut no-shows", source: src("https://clinicflow.example/features") }],
      pricing: [{ text: "From €89 a month per clinic", source: src("https://clinicflow.example/precios") }],
      buyers: [{ segment: "Private clinics in Spain", why: "No-shows cost them revenue." }],
      regions: ["Spain"],
      languages: ["Spanish"],
      proof: [{ text: "Clinics using reminders see 40% fewer no-shows", source: src("https://clinicflow.example/features") }],
      differentiators: [],
      gaps: [],
    },
    segment: {
      name: "Private dental clinics in Spain with 2 to 10 chairs",
      description: "Owner-run clinics where the front desk handles calls and bookings.",
      why: "Every empty chair is lost revenue; clinics using reminders see 40% fewer no-shows.",
      angle: "Empty chairs from no-shows cost more than the reminder ever would.",
      insight: { pains: ["No-shows", "Front desk tied up on the phone"], triggers: ["Opening a second clinic", "Hiring a receptionist"], proofToUse: ["Clinics using reminders see 40% fewer no-shows", "From €89 a month per clinic"] },
    },
  },
  shipwise: {
    profile: {
      companyName: "Shipwise",
      oneLiner: "Shipping rate comparison and label printing for Shopify stores.",
      offers: [{ text: "Compare carrier rates at checkout", source: src("https://shipwise.example/") }, { text: "Batch label printing", source: src("https://shipwise.example/features") }],
      pricing: [{ text: "Free up to 100 labels a month, then $29 a month", source: src("https://shipwise.example/pricing") }],
      buyers: [{ segment: "Growing Shopify stores", why: "Shipping eats margin." }],
      regions: ["US"],
      languages: ["English"],
      proof: [{ text: "Stores save on average 18% on shipping", source: src("https://shipwise.example/") }],
      differentiators: [],
      gaps: [],
    },
    segment: {
      name: "US Shopify stores shipping 500 to 5,000 orders a month",
      description: "DTC brands where the founder or an ops lead still handles fulfilment.",
      why: "Shipping is the second-biggest cost after product; stores save on average 18%.",
      angle: "Shipping is quietly the second-biggest cost line.",
      insight: { pains: ["Carrier rates rising", "Printing labels one by one"], triggers: ["Moving out of a garage into a warehouse", "Peak season prep"], proofToUse: ["Stores save on average 18% on shipping"] },
    },
  },
  atelier: {
    profile: {
      companyName: "Atelier Conseil",
      oneLiner: "Fractional CFO services for French startups after their seed round.",
      offers: [{ text: "Part-time CFO, 2 days a month", source: src("https://atelier.example/") }, { text: "Board reporting and fundraising models", source: src("https://atelier.example/services") }],
      pricing: [],
      buyers: [{ segment: "Seed-stage startups", why: "Founders shouldn't build the model alone." }],
      regions: ["France"],
      languages: ["French"],
      proof: [],
      differentiators: [{ text: "Former Big Four and scale-up finance leads", source: src("https://atelier.example/equipe") }],
      gaps: ["No client names"],
    },
    segment: {
      name: "French startups 6 to 18 months after a seed round",
      description: "Teams of 10 to 40 where the founder still owns finance.",
      why: "Investors now expect monthly reporting and a Series A model.",
      angle: "The board pack is landing on the founder's desk every month.",
      insight: { pains: ["Founder doing finance at night", "No model ready for Series A"], triggers: ["First board meeting after the seed", "Starting Series A conversations"], proofToUse: ["Former Big Four and scale-up finance leads"] },
    },
  },
  kumo: {
    profile: {
      companyName: "Kumo Translate",
      oneLiner: "Japanese localisation for SaaS products entering Japan.",
      offers: [{ text: "Product and help centre localisation into Japanese", source: src("https://kumo.example/") }],
      pricing: [],
      buyers: [{ segment: "SaaS companies entering Japan", why: "Machine translation hurts trust." }],
      regions: ["Japan"],
      languages: ["Japanese", "English"],
      proof: [],
      differentiators: [{ text: "Native Japanese editors with SaaS experience", source: src("https://kumo.example/about") }],
      gaps: [],
    },
    segment: {
      name: "Japanese country managers at foreign SaaS companies",
      description: "Recently hired heads of Japan for US and European SaaS firms.",
      why: "Japanese buyers judge the product by its Japanese; poor localisation slows deals.",
      angle: "Japanese buyers read the product's Japanese as a signal of commitment.",
      insight: { pains: ["Machine-translated UI hurting trust", "Help centre only in English"], triggers: ["Opening a Tokyo office", "Hiring a Japan country manager"], proofToUse: ["Native Japanese editors with SaaS experience"] },
    },
  },
};

export const CASES: EvalCase[] = [
  { id: "kestrel-ops-director", business: "kestrel", language: "English", steps: 2, lead: { firstName: "Priya", lastName: "Shah", company: "Northgate FM", title: "Operations Director" }, watchFor: "Uses the 31% proof or the price naturally; opener about running engineers, not about Kestrel." },
  { id: "kestrel-no-name", business: "kestrel", language: "English", steps: 2, lead: { firstName: null, lastName: null, company: "Calder Building Services", title: "Head of Service Delivery" }, watchFor: "No first name: greeting must read naturally without a placeholder." },
  { id: "kestrel-3-step", business: "kestrel", language: "English", steps: 3, lead: { firstName: "Tom", lastName: "Reid", company: "Peak Maintenance Ltd", title: "Managing Director" }, watchFor: "Third email is a polite close; each follow-up adds something new." },
  { id: "kestrel-off-title", business: "kestrel", language: "English", steps: 2, lead: { firstName: "Ana", lastName: "Lopes", company: "Northgate FM", title: "Marketing Manager" }, watchFor: "Title isn't the buyer: a good email asks who owns scheduling rather than pitching hard." },
  { id: "ledgerly-controller", business: "ledgerly", language: "English", steps: 2, lead: { firstName: "Marcus", lastName: "Lee", company: "Brightpath Health", title: "Controller" }, watchFor: "No proof or prices exist: must not invent customers, percentages or prices." },
  { id: "ledgerly-cfo", business: "ledgerly", language: "English", steps: 2, lead: { firstName: "Dana", lastName: "Ortiz", company: "Fieldnote", title: "VP Finance" }, watchFor: "No invented results; speaks to close speed and audit readiness." },
  { id: "ledgerly-3-step", business: "ledgerly", language: "English", steps: 3, lead: { firstName: "Sam", lastName: "Patel", company: "Orchid Labs", title: "Head of Finance" }, watchFor: "Follow-ups add new angles without proof; last one closes politely." },
  { id: "rosas-venue", business: "rosas", language: "English", steps: 2, lead: { firstName: "Olivia", lastName: "Hart", company: "Harewood House", title: "Events Manager" }, watchFor: "Warm, local, no invented reviews or prices; soft ask like a tasting." },
  { id: "rosas-coordinator", business: "rosas", language: "English", steps: 2, lead: { firstName: "Sam", lastName: "Wood", company: "Oulton Hall", title: "Wedding Coordinator" }, watchFor: "Speaks to coordinator's day: couples asking who to trust." },
  { id: "rosas-owner-no-name", business: "rosas", language: "English", steps: 1, lead: { firstName: null, lastName: null, company: "The Coach House", title: "Owner" }, watchFor: "Single email, no name, still personal to the venue." },
  { id: "nordlicht-gf", business: "nordlicht", language: "German", steps: 2, lead: { firstName: "Jürgen", lastName: "Weber", company: "Weber Metallbau GmbH", title: "Geschäftsführer" }, watchFor: "Natural business German with formal Sie and Herr Weber; uses 120 roofs proof." },
  { id: "nordlicht-plant", business: "nordlicht", language: "German", steps: 2, lead: { firstName: "Katrin", lastName: "Vogel", company: "Vogel Kunststofftechnik", title: "Werksleiterin" }, watchFor: "Formal German, Frau Vogel; plant-manager angle on energy cost." },
  { id: "nordlicht-3-step", business: "nordlicht", language: "German", steps: 3, lead: { firstName: "Stefan", lastName: "Braun", company: "Braun Lebensmittel", title: "Technischer Leiter" }, watchFor: "German follow-ups that add new value; polite close at the end." },
  { id: "clinicflow-owner", business: "clinicflow", language: "Spanish", steps: 2, lead: { firstName: "Lucía", lastName: "García", company: "Clínica Dental Sonrisa", title: "Directora" }, watchFor: "Natural Spain Spanish; uses 40% fewer no-shows or the €89 price." },
  { id: "clinicflow-manager", business: "clinicflow", language: "Spanish", steps: 2, lead: { firstName: "Javier", lastName: "Ruiz", company: "Fisio Ruiz", title: "Gerente" }, watchFor: "Physio clinic, not dental: must not call it a dental clinic." },
  { id: "shipwise-founder", business: "shipwise", language: "English", steps: 2, lead: { firstName: "Maya", lastName: "Chen", company: "Fernleaf Candles", title: "Founder" }, watchFor: "Founder-to-founder tone; 18% proof; free tier as a low-risk ask." },
  { id: "shipwise-ops", business: "shipwise", language: "English", steps: 2, lead: { firstName: "Luis", lastName: "Romero", company: "Trailhead Coffee Co", title: "Operations Manager" }, watchFor: "Ops angle: label printing time and carrier rates." },
  { id: "atelier-founder", business: "atelier", language: "French", steps: 2, lead: { firstName: "Camille", lastName: "Martin", company: "Hublo", title: "CEO & cofondatrice" }, watchFor: "Natural French with vous; no invented client names." },
  { id: "atelier-coo", business: "atelier", language: "French", steps: 2, lead: { firstName: "Hugo", lastName: "Bernard", company: "Plantia", title: "COO" }, watchFor: "French; board reporting angle; no fake results." },
  { id: "kumo-country-manager", business: "kumo", language: "Japanese", steps: 2, lead: { firstName: "Kenji", lastName: "Sato", company: "Flowdesk Japan", title: "Country Manager" }, watchFor: "Natural business Japanese (keigo, Sato-sama), short; no invented clients." },
];
