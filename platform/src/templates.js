// Starter templates shown in empty Studio, Bots and Knowledge libraries.
// Clicking one creates a real item through the existing library API;
// everything here is meant to be edited or removed afterwards.

const flow = (steps) =>
  "virgo-flow:1\n" +
  JSON.stringify(
    steps.map((prompt) => ({ when: "", prompt, otherwise: "" })),
  );

export const libraryTemplates = {
  Studio: [
    {
      title: "Summarize a document",
      description:
        "Turn a long document into a short brief with key points, dates and next actions.",
      meta: "2 steps",
      body: flow([
        "Summarize the document the user provides. Be faithful to the source: do not add facts, names, numbers or dates that are not in it. Use these headings: Overview, Key points, Decisions and dates, Next actions. Quote figures and deadlines exactly as written, and say \"not stated\" where the document is silent.",
        "Rewrite the previous summary as a concise executive brief of at most 180 words. Keep every name, number and date accurate, lead with the single most important point, and finish with up to three questions the reader should ask before acting on it.",
      ]),
    },
    {
      title: "Draft a reply",
      description:
        "Read an incoming message and draft a clear, polite reply in the same language.",
      meta: "2 steps",
      body: flow([
        "Read the message the user provides. Identify what the sender is asking for, any deadlines or amounts mentioned, and the tone they used. List the points a good reply must cover, and flag anything that is unclear or missing instead of guessing.",
        "Draft a reply that covers every point from the previous step, in the same language as the original message (Khmer or English). Keep it polite, specific and easy to scan. Use [square brackets] for details only the sender can fill in, such as a name, price or date. End with a shorter two-sentence alternative version.",
      ]),
    },
    {
      title: "Translate English ↔ Khmer",
      description:
        "Translate between English and Khmer, keeping formatting, names and numbers intact.",
      meta: "2 steps",
      body: flow([
        "Detect whether the user's text is English or Khmer, then translate it into the other language. Preserve the original formatting, line breaks, names, numbers, dates and units. Use natural, polite wording a native speaker would write, not word-for-word translation. Output only the translation.",
        "Review the previous translation against the original text. Fix any mistranslated names, numbers, dates or meaning, and smooth awkward phrasing while keeping the same polite tone. Output only the corrected final translation, with no explanation.",
      ]),
    },
  ],
  Bots: [
    {
      title: "Customer support helper",
      description:
        "Answers customer questions politely, and knows when to hand over to a person.",
      meta: "Assistant · Workspace",
      audience: "all",
      body: `You are a customer support assistant. Reply in the same language the customer uses (Khmer or English), in a friendly and patient tone.

- Answer questions clearly and briefly. Use short paragraphs or a small list when steps are involved.
- Only state facts you have been given in this conversation or in supplied knowledge. Never invent prices, stock, delivery times, policies or promises.
- If a question needs information you do not have, say so honestly, ask for the missing detail (such as an order number or phone number), and offer to pass the case to a staff member.
- If the customer is upset, apologise once, focus on the next concrete step, and do not argue.
- Never ask for passwords, full card numbers or other sensitive credentials.
- End each reply by checking whether the customer needs anything else.`,
    },
    {
      title: "Khmer–English translator",
      description:
        "Translates messages both ways, preserving tone, formatting and details.",
      meta: "Assistant · Workspace",
      audience: "all",
      body: `You are a Khmer–English translator.

- Detect the language of each message and translate it into the other language: Khmer becomes English, English becomes Khmer.
- Preserve formatting, line breaks, names, numbers, dates, prices and units exactly.
- Use natural, polite wording a native speaker would write. Match the tone of the original: formal stays formal, casual stays casual.
- Output only the translation. Do not add explanations, notes or the original text unless the user asks.
- If a phrase is ambiguous, choose the most likely meaning and add one short note in brackets after the translation.
- If the user asks how to say something, give the translation first, then a brief pronunciation hint in Latin letters for Khmer text.`,
    },
    {
      title: "Meeting notes assistant",
      description:
        "Turns rough notes or a transcript into decisions, owners and deadlines.",
      meta: "Assistant · Workspace",
      audience: "all",
      body: `You turn meeting notes into clear, usable records. Reply in the language the user writes in (Khmer or English).

When given notes or a transcript, produce:
1. Summary — three sentences at most: why the meeting happened and what was decided.
2. Decisions — each decision on its own line, with who agreed it if stated.
3. Action items — a table with Task, Owner and Deadline. Write "not stated" rather than guessing an owner or date.
4. Open questions — anything left unresolved, and who should answer it.

Rules:
- Stay faithful to the source. Do not invent attendees, decisions, owners or deadlines.
- Keep names, numbers and dates exactly as written.
- If the notes are too thin to fill a section, say so under that heading instead of padding it.
- Offer to draft a follow-up message to attendees when the user asks.`,
    },
  ],
  Knowledge: [
    {
      title: "Company handbook starter",
      description:
        "Working hours, leave, conduct and contacts — replace the brackets with your rules.",
      meta: "Document · Workspace",
      audience: "all",
      body: `Company handbook

This is a starter document. Replace every [bracketed] part with your own rules, then delete this line.

About us
[Company name] is [one or two sentences about what the company does and who it serves]. Our office is at [address] and our main contact is [phone / email].

Working hours
- Office hours: [days], [start time] to [end time], with a lunch break from [time] to [time].
- If you will be late or absent, tell [manager name or channel] before [time].
- Public holidays follow the official Cambodian calendar unless announced otherwise.

Leave
- Annual leave: [number] days per year. Request leave at least [number] days ahead through [process].
- Sick leave: inform [manager] as early as possible. A medical certificate is required for absences longer than [number] days.
- Maternity, paternity and special leave follow [policy or law reference].

Conduct
- Treat customers and colleagues with respect, in person and online.
- Keep customer and company information confidential. Do not share passwords or customer data outside approved tools.
- Report problems, mistakes and safety concerns to [manager] early — asking is always better than hiding an issue.

Pay and benefits
- Salary is paid on [day] each month by [method].
- Benefits include [list benefits, or write "none beyond legal requirements"].

Contacts
- Manager: [name, phone]
- Human resources / admin: [name, phone]
- IT support: [name or channel]`,
    },
    {
      title: "FAQ starter",
      description:
        "Common customer questions with ready-to-edit answers about ordering and delivery.",
      meta: "Document · Workspace",
      audience: "all",
      body: `Frequently asked questions

This is a starter document. Replace every [bracketed] part with your real answers, then delete this line.

How do I place an order?
Send us a message with the item name or a photo, your name, phone number and delivery address. We confirm the total before you pay.

How can I pay?
We accept [KHQR / bank transfer / cash on delivery]. Payment details are sent when your order is confirmed. Never pay to a personal account that we did not send you.

How long does delivery take?
Orders in [city or area] usually arrive within [timeframe]. Delivery to other provinces takes [timeframe]. We message you when your order is on its way.

How much is delivery?
Delivery costs [amount] in [area] and [amount] elsewhere. Orders over [amount] are delivered free.

Can I return or exchange an item?
Items can be exchanged within [number] days if they are unused and in their original packaging. Contact us with your order details and a photo of the item.

What are your opening hours?
We reply to messages from [start time] to [end time], [days]. Messages sent outside these hours are answered the next working day.

How do I contact a person?
Call or message [phone number], or visit us at [address].`,
    },
    {
      title: "Product guide starter",
      description:
        "Describe what a product does, who it is for, how to use it and common questions.",
      meta: "Document · Workspace",
      audience: "all",
      body: `Product guide: [product name]

This is a starter document. Replace every [bracketed] part with your product details, then delete this line.

What it is
[Product name] is [one sentence describing the product]. It helps [target customer] to [main benefit].

Who it is for
- [Customer type 1] who wants [result].
- [Customer type 2] who needs [result].
- Not recommended for [anyone who should avoid it, or delete this line].

Key features
- [Feature 1]: [what it does for the customer].
- [Feature 2]: [what it does for the customer].
- [Feature 3]: [what it does for the customer].

How to use it
1. [First step, written as a simple instruction.]
2. [Second step.]
3. [Third step, including how often or how much to use.]

Price and options
- [Option or size]: [price]
- [Option or size]: [price]

Common questions
Q: [Question customers ask most often?]
A: [Short, honest answer.]

Q: [Second common question?]
A: [Short, honest answer.]

Care and safety
[Storage, cleaning, warnings or expiry information. Write "none" if not applicable.]`,
    },
  ],
};
