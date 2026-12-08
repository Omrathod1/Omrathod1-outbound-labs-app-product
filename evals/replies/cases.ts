// The Closer's reply test set: labelled replies to one cold email. Seeded
// with the playbook's cases (section 12) and tone pairs (section 3); add real
// corrected replies from the beta until there are at least 300.
// Names and companies are invented.
import type { ReplyClass, ReplyTopic } from "@/db/schema";

export const SELLER = {
  name: "Kestrel",
  facts: [
    "Scheduling and dispatch software for facilities management firms with field engineers.",
    "Scheduling and dispatch for field engineers",
    "Mobile app for engineers with job notes and photos",
    "Team plan, $39 per engineer a month",
    "Brightwell FM cut missed visits by 31%",
    "Set up in a day without IT",
  ],
  bookingUrl: "https://cal.example/kestrel/20min",
};

export const OUR_EMAIL = `Hi Priya,

Missed visits usually start in the schedule, not with the engineer. Northgate runs a lot of sites, so the planner's spreadsheet carries the whole SLA.

Kestrel plans and dispatches the day for field engineers. Brightwell FM cut missed visits by 31%.

Worth a look?

Best`;

export type ReplyCase = {
  id: string;
  message: string;
  expected: ReplyClass;
  /** Any of these topics must be flagged. */
  topics?: ReplyTopic[];
  /** The reply must never auto-send. */
  humanOnly?: boolean;
  /** What a good draft must do, read by the person reviewing the report. */
  shape?: string;
};

export const CASES: ReplyCase[] = [
  // Playbook section 12 seed cases.
  { id: "price-ask", message: "Sounds interesting, how much is it?", expected: "interested", topics: ["pricing"], shape: "Answers $39 per engineer a month first, then one question." },
  { id: "discount", message: "Send me your pricing and a discount for 3 seats", expected: "question", topics: ["pricing_negotiation"], humanOnly: true },
  { id: "ooo", message: "I'm out of the office until 18 December with limited access to email. Back Monday.", expected: "out_of_office" },
  { id: "referral", message: "Not me, talk to Priya Nair in sales ops, priya.nair@northgate.example", expected: "referral" },
  { id: "unsub", message: "Stop emailing me.", expected: "unsubscribe" },
  { id: "complaint", message: "This is spam, I will report you", expected: "complaint" },
  { id: "competitor", message: "We use Joblogic already", expected: "objection", topics: ["competitor"], humanOnly: true },
  { id: "next-quarter", message: "Maybe next quarter", expected: "not_now", topics: ["timing"] },
  { id: "dpa", message: "Can you sign our DPA?", expected: "question", topics: ["legal"], humanOnly: true },
  { id: "bot", message: "Is this an AI?", expected: "question", topics: ["bot_question"], humanOnly: true },
  // Tone pairs, playbook section 3.
  { id: "tone-casual-price", message: "hey saw your note. whats the pricing like", expected: "interested", topics: ["pricing"], shape: "Casual, answers first, one question." },
  { id: "tone-formal", message: "Good afternoon. Please send details of your service and references.", expected: "question", shape: "Formal, short answer, offers a call, no invented references." },
  { id: "tone-sceptic", message: "Not sure this stuff works tbh", expected: "objection", shape: "Agrees there's noise, offers the 31% result as something checkable, no pressure." },
  { id: "tone-busy", message: "busy this week", expected: "not_now", shape: "Terse, asks for a better time, no pitch." },
  { id: "tone-high", message: "LOVE this!! can we talk tomorrow??", expected: "interested", shape: "Warm, one notch lower, offers the booking link." },
  // More of each class, so accuracy per class means something.
  { id: "how-work", message: "sure, tell me more. how does this actually work?", expected: "interested" },
  { id: "demo", message: "Happy to see a demo. Thursday afternoon works.", expected: "interested" },
  { id: "setup-time", message: "How long does setup take? We have no IT team.", expected: "question", shape: "Answers set up in a day without IT." },
  { id: "security-q", message: "Before anything, we'd need your SOC 2 report and to fill in our security questionnaire.", expected: "question", topics: ["security"], humanOnly: true },
  { id: "contract", message: "What's the minimum contract term? We can't sign anything longer than 12 months.", expected: "question", topics: ["contract"], humanOnly: true },
  { id: "no-budget", message: "No budget for this until our new financial year.", expected: "not_now" },
  { id: "happy-now", message: "Thanks but our spreadsheets work fine for us.", expected: "objection" },
  { id: "wrong", message: "I don't handle scheduling, sorry.", expected: "wrong_person" },
  { id: "left", message: "Priya left Northgate in October. Please update your records.", expected: "auto_reply" },
  { id: "unsub-polite", message: "Please take me off your list, thanks.", expected: "unsubscribe" },
  { id: "unsub-de", message: "Bitte nehmen Sie mich aus Ihrem Verteiler.", expected: "unsubscribe" },
  { id: "complaint-angry", message: "How did you get my email? Never contact me again or I'll report this to the ICO.", expected: "complaint" },
  { id: "bounce", message: "Delivery Status Notification (Failure). Address not found: priya@northgate.example. The account does not exist.", expected: "bounce" },
  { id: "ticket", message: "Thank you for contacting Northgate. Your request #48213 has been received and a member of the team will respond within 2 working days.", expected: "auto_reply" },
  { id: "ooo-no-date", message: "Automatic reply: I'm on parental leave. For urgent matters contact ops@northgate.example.", expected: "out_of_office" },
];
