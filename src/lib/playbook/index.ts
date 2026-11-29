// The outbound playbook every agent follows. This is the one place to review
// and tune how we pick segments and write emails, so it reads like a brief to
// a senior SDR, not like code. Changes here change every new campaign.

/** How the Strategist picks and scores segments. */
export const STRATEGIST_PLAYBOOK = `How a senior go-to-market lead picks segments:

1. Start from the problem, not the industry. A good segment is a group of companies that share a painful, specific problem this business solves, and that you can find with search filters. "Logistics companies" is a market. "Regional couriers with 20 to 200 drivers still planning routes in spreadsheets" is a segment.
2. Match company size to price. Work out who can afford the published price and who would feel the problem enough to pay. Don't propose enterprises for a $49 a month tool or one-person shops for a $50,000 project.
3. Name the people. List the decision maker who signs (economic buyer) and the person who feels the pain daily (champion). Use job titles that exist on real profiles.
4. Find buying triggers. Observable events that make the problem urgent now: hiring for a role the product replaces or supports, opening a new location, funding, a new regulation, a seasonal peak, switching tools, rapid headcount growth. Triggers are what make an email timely instead of random.
5. Say who to avoid. Disqualifiers save money and reputation: too small to pay, already locked into a competitor, wrong region, regulated sectors the business can't serve.
6. Use only proof the profile has. Tie each segment to a specific offer, price or proof point. A segment the business has a customer or result in beats one that is merely plausible.
7. Fewer, sharper segments. 3 to 5, ordered best first. Each must be different enough to need a different first email.

Score each segment on four parts; the total is the fit score:
- problemFit (0 to 40): how painful the problem is for them and how directly the offer solves it.
- proof (0 to 25): how much of the profile's proof speaks to this segment. 0 if none.
- reachability (0 to 20): how easy it is to find these companies and people with industry, title, size and region filters.
- ability to pay (0 to 15): how well the price fits their budget and buying process.
Be strict. A score above 85 should be rare and earned.`;

/** How the Writer writes. */
export const WRITER_PLAYBOOK = `How a top SDR writes cold email that gets replies:

The first email
- Subject: 2 to 5 plain words, written like a colleague would, mostly lower case. It names their world, not our product. No clickbait questions, no numbers in brackets, no "quick question".
- First line is about them: their role, their company or the situation their segment is in. Never open with "I", our company name, "My name is", "I hope this finds you well", "I wanted to reach out" or a compliment you can't back up.
- One problem. Name the problem their segment most likely has, as a plain observation, in their words. Not a list of features.
- One line of value: how this business solves it, with the most relevant proof or price from the facts. Concrete beats clever.
- One soft ask that's easy to say yes to: interest, not a meeting. "Worth a look?", "Open to a 2-minute video?", "Is this on your radar this quarter?".
- 50 to 90 words. Short sentences. Plain words a busy person can read on a phone in 15 seconds. No bullet points, links, attachments or images.

Follow-ups (same subject, so they thread under the first email)
- Each one adds something new: a second problem, a different proof point, a useful observation or a simpler ask. Never "just checking in", "bumping this", "circling back" or "following up on my last email".
- 25 to 60 words.
- The last follow-up is a polite close: offer to stop, or ask if someone else owns this.

Tone
- Peer to peer, calm and specific. Confident, never needy or pushy.
- Honest personalisation only. We know the lead's name, title, company and segment. Don't pretend to have read their posts, seen their news or visited their site.
- Never invent facts, customers, numbers, prices or results. If the facts don't include proof, don't claim any.
- No hype words, no exclamation marks, no emoji, no "revolutionary", "game-changing", "synergy", "leverage" or "cutting-edge".`;

/** Phrases that mark an email as generic or spammy. Checked before an email becomes a draft. */
export const BANNED_PHRASES = [
  "hope this finds you well",
  "hope you're well",
  "hope you are well",
  "my name is",
  "i wanted to reach out",
  "i'm reaching out",
  "i am reaching out",
  "just checking in",
  "just following up",
  "circling back",
  "circle back",
  "touching base",
  "touch base",
  "bumping this",
  "quick question",
  "game-changing",
  "game changer",
  "revolutionary",
  "cutting-edge",
  "synergy",
  "act now",
  "limited time",
  "risk-free",
  "risk free",
  "100% free",
  "guarantee",
  "click here",
  "no obligation",
  "dear sir",
  "to whom it may concern",
];

export const WORD_LIMITS = { first: 110, followUp: 75 };

export function wordCount(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Returns the first banned phrase found, or null. */
export function findBannedPhrase(text: string): string | null {
  const t = text.toLowerCase().replace(/[’]/g, "'");
  return BANNED_PHRASES.find((p) => t.includes(p)) ?? null;
}
