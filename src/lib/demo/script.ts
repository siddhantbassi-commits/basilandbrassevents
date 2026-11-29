/**
 * The sample show's script: what each guest writes and when (virtual minutes after the start of the 45-minute window).
 * It is hand-written, varied on purpose, and every line is something a real guest might send. Guests not listed never
 * answer. G017 is a VIP who stays silent, so the host is escalated at the close.
 */
export interface ScriptedReply { min: number; guestId: string; body: string; shows: string }

export const SCRIPT: ScriptedReply[] = [
  { min: 1, guestId: "G003", body: "Yes, count me in!", shows: "a plain yes" },
  { min: 2, guestId: "G001", body: "Delighted to join. I'll be bringing my husband. We are both vegetarian.", shows: "VIP with a plus-one and two dietary needs" },
  { min: 3, guestId: "G005", body: "Yes I'll be there, plus one. My guest is vegan.", shows: "plus-one, one vegan" },
  { min: 4, guestId: "G008", body: "Sorry, I can't make it this time. Do invite me to the next one!", shows: "a decline" },
  { min: 5, guestId: "G010", body: "Maybe, it depends on my flight. Will confirm later.", shows: "a maybe: one clarifying email" },
  { min: 5, guestId: "G011", body: "Yes, I'll be there. Looking forward to it.", shows: "VIP yes" },
  { min: 6, guestId: "G012", body: "Yes! Me and 2 colleagues. One of us is gluten free.", shows: "three seats, a dietary need" },
  { min: 7, guestId: "G014", body: "Count me in. No pork please.", shows: "dietary only" },
  { min: 8, guestId: "G006", body: "Yes, with my wife and our two kids.", shows: "VIP party of four" },
  { min: 9, guestId: "G015", body: "haan bhai, aa raha hoon, ek dost ke saath. Jain khana please.", shows: "Hinglish, plus-one, Jain" },
  { min: 9, guestId: "G024", body: "Let me check my calendar and get back to you.", shows: "a VIP maybe" },
  { min: 10, guestId: "G002", body: "Please stop emailing me about this.", shows: "an opt-out: never emailed again" },
  { min: 11, guestId: "G018", body: "Yes, I'm in. I have a nut allergy.", shows: "an allergy" },
  { min: 12, guestId: "G020", body: "Will try to come, not sure yet.", shows: "another maybe" },
  { min: 13, guestId: "G021", body: "Yes, bringing my wife and son. Wife is vegan, I'm vegetarian.", shows: "mixed dietary in one party" },
  { min: 14, guestId: "G004", body: "Automatic reply: I am out of the office until Monday and will have limited access to email.", shows: "an out-of-office, not a reply" },
  { min: 16, guestId: "G022", body: "Sorry for the late reply, yes please count me in.", shows: "answered after reminder 1" },
  { min: 17, guestId: "G023", body: "Yes, +1 please. Halal food for both of us.", shows: "plus-one, halal" },
  { min: 18, guestId: "G025", body: "No, I have another event that evening. Thank you!", shows: "a decline" },
  { min: 19, guestId: "G027", body: "Yes, bringing the family.", shows: "yes, but how many? one clarifying email" },
  { min: 19, guestId: "G024", body: "Yes, I'll come. Plus one, he's vegetarian.", shows: "the VIP answers the clarifying question" },
  { min: 20, guestId: "G028", body: "Yes definitely.", shows: "a plain yes" },
  { min: 21, guestId: "G010", body: "Good news, I can make it. Just me.", shows: "the maybe resolves to yes" },
  { min: 22, guestId: "G029", body: "Yes, two of us. I'm diabetic.", shows: "two seats, diabetic" },
  { min: 23, guestId: "G030", body: "I will come with my team, 3 people in all.", shows: "a party of three" },
  { min: 25, guestId: "G031", body: "Yes, count me in.", shows: "a plain yes" },
  { min: 26, guestId: "G020", body: "Actually no, I won't be able to make it. Sorry.", shows: "the maybe resolves to no" },
  { min: 27, guestId: "G027", body: "Family of four including me.", shows: "the family answers: four seats" },
  { min: 31, guestId: "G032", body: "Yes please, plus one, we are both eggless.", shows: "answered after reminder 2" },
  { min: 32, guestId: "G033", body: "Yes!", shows: "a plain yes" },
  { min: 33, guestId: "G034", body: "Yes, 2 colleagues joining me. All vegetarian.", shows: "a party of three" },
  { min: 35, guestId: "G035", body: "Yes with my partner.", shows: "a plus-one" },
  { min: 37, guestId: "G036", body: "Can't make it, sorry.", shows: "a decline" },
  { min: 39, guestId: "G037", body: "Yes, bringing 1 guest. I'm allergic to shellfish.", shows: "the room is nearly full" },
  { min: 40, guestId: "G038", body: "Yes, count me in.", shows: "the over-capacity moment: the waitlist begins" },
];

export const SCRIPT_REPLY_COUNT = SCRIPT.length;
