/**
 * readWithRules: a deterministic, conservative reader for English and common Hinglish (Hindi in Latin script).
 *
 * Principle: a wrong YES costs the agency money, UNCLEAR just triggers one clarifying email. So anything doubtful,
 * hedged, sarcastic, conditional, a bare question, or a mix of yes and no is UNCLEAR. Opt-out phrases always win.
 *
 * Counting rules (the model prompt uses the same ones):
 *  - extraSeats counts people brought IN ADDITION to the guest. Nothing mentioned while coming = 0.
 *  - "plus one" / "+1" = 1. "my wife and two kids" = 3. "me and my wife" = 1. "just me" = 0.
 *  - A total that includes the guest ("family of 4", "party of 3", "we are 4", "the two of us", "2 seats") is total - 1.
 *  - A number without a clear meaning, a plural with no number ("the kids", "some friends"), "the family", a hedged
 *    extra ("might bring my wife"), "we" with no count, or more than MAX_EXTRA_SEATS is ambiguous (extraSeats null).
 *  - Dietary counts are PEOPLE: "I'm vegetarian, my wife is vegan" is vegetarian 1 + vegan 1; "2 vegetarians" is 2;
 *    "we are all vegetarian" is the whole party; a bare "veg food please" is 1.
 */
import { extractDietaryLabels, normaliseDietaryLabel } from "../dietary";
import type { DietaryItem, Intent, Reading } from "../types";
import { MAX_EXTRA_SEATS } from "../types";
import { looksLikeAutoReplyText } from "./autoreply";
import type { ReadInput } from "./port";
import { scanInjection } from "./untrusted";

const MAX_TEXT = 4000;

// ------------------------------------------------------------------ normalisation

const NUMBER_WORDS: Record<string, number> = {
  one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, panch: 5, six: 6, chhe: 6, seven: 7, saat: 7, eight: 8, aath: 8, nine: 9, nau: 9, ten: 10, das: 10, eleven: 11, twelve: 12, dozen: 12,
};
const NUM_WORD_RE = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|ek|do|teen|char|chaar|paanch|panch|chhe|saat|aath|nau|das";
const NUM_RE = `\\d{1,3}|${NUM_WORD_RE}`;

function toNumber(s: string | undefined): number | null {
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number.parseInt(s, 10);
  const n = NUMBER_WORDS[s.toLowerCase()];
  return n === undefined ? null : n;
}

const EMOJI_RE = /[\p{Extended_Pictographic}‍️]/gu;

function normalise(raw: string): string {
  return raw
    .slice(0, MAX_TEXT)
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/?[a-z][^<>]{0,200}>/gi, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .normalize("NFKC")
    .replace(/[‘’‛`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, " - ")
    .replace(EMOJI_RE, " ")
    .toLowerCase()
    .replace(/\r\n?/g, "\n")
    .replace(/\n+/g, " . ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** Contractions and phrases that would be misread, rewritten before any pattern runs. */
function prepare(t: string): string {
  return (
    t
      // enthusiasm that contains a negation word
      .replace(/\b(can'?t|cannot|can not|couldn'?t) wait\b/g, " eagerly awaiting ")
      .replace(/\b(wouldn'?t|won'?t|couldn'?t|would not|will not|cannot|can'?t) (miss|say no)\b/g, " eagerly awaiting ")
      .replace(/\bno (problem|worries|worry|issue|issues|doubt|trouble|hurry)\b/g, " fine ")
      .replace(/\bnot a (problem|worry|bother|issue)\b/g, " fine ")
      .replace(/\bno way (i|we)(?:'d| would| will|'ll|'m| am| are|'re)? (?:be )?(miss|missing|skip|skipping|passing on)\b/g, " eagerly awaiting ")
      // a greeting to the team is not a person we count
      .replace(/\b(hi|hello|hey|dear|thanks|thank you|greetings|hola|namaste)[ ,]+(?:(?!(?:we|i|you|us|are|is|will|yes|no|all|my|our)\b)[a-z&]+ ){0,4}(team|folks|guys)\b/g, " $1 ")
      // "don't remove me from the guest list" keeps the guest on the list
      .replace(/\b(?:please )?(?:do not|don'?t|dont|never|no need to) (?:remove|take me off|cancel|delete|drop|cross)\b[^.!?,;]{0,40}/g, " keep me on the list ")
      // a leading "no" that answers the other questions ("no, just me", "nope, no allergies")
      .replace(/^(?:no|nope|nah)[,.!]?\s+(?=(?:just|only) me\b|alone\b|solo\b|nobody\b|no one\b|no guests?\b|no plus|nothing\b|none\b|i eat\b|i'?m (?:not )?(?:veg|fussy|alone)|i'?m (?:good|fine|ok|okay)\b|no (?:allerg|diet|restriction|special|preference))/, " ")
      .replace(/\b(?:no|nope|nah)[,.!]?\s+(?=(?:no|nothing|none|not any)\b[^.]{0,20}(?:allerg|dietar|restriction|preference|requirement))/g, " ")
      .replace(/\balerg/g, "allerg")
      .replace(/\bnot going to lie\b|\bno offen[cs]e\b/g, " honestly ")
      .replace(/\b(?:nothing|nobody|no one|no way)\b[^.!?,]{0,20}\b(?:stop|keep|prevent|hold) (?:me|us)\b/g, " eagerly awaiting ")
      // "I'd love to, but ..." and "I wish I could" are declines
      .replace(/\b(i|we)('d| would| 'd) (really |absolutely |so |definitely )?(love|like) to(?: (?:come|attend|join|be there|make it|be a part|be part|have come|go))?(?: [a-z]{1,12}){0,2},? (but|except|however)\b/g, " i can't make it, but")
      .replace(/\b(i|we) wish (i|we) (could|can|were able|was able)\b/g, " i can't make it ")
      .replace(/\bwish i (could|can)\b/g, " i can't make it ")
      // spelling variants
      .replace(/\bcant\b/g, "can't")
      .replace(/\bwont\b/g, "won't")
      .replace(/\bdont\b/g, "don't")
      .replace(/\bim\b/g, "i'm")
      .replace(/\bill\b(?= (be|come|attend|join|try|see))/g, "i'll")
      .replace(/\bplus[- ]?one\b/g, "plus one")
      .replace(/\bplus[- ]?1\b/g, "plus one")
      .replace(/\bu\b/g, "you")
  );
}

// ------------------------------------------------------------------ lexicons

const OPT_OUT: RegExp[] = [
  /\bunsubscri\w*/,
  /\bopt[- ]?out\b/,
  /\bstop (emailing|e-mailing|messaging|contacting|sending|mailing|writing|texting|bothering|spamming|harassing|pestering|these|this|that|all|it\b)/,
  /\bplease stop\b(?! (?:by|at|in|over|off|worrying|worry|bringing))/,
  /\bstop (it|now)\b/,
  /\b(quit|cease) (emailing|contacting|messaging|sending|writing|mailing)/,
  /\bremove (me|my (name|email|address|details|number|id))\b(?! from (the |this |your |that )?(guest|attendee|attendance|rsvp|invite|invitation|event|party|dinner|list of attendees|reservation))/,
  /\btake me off\b(?! (the |this |your )?(guest|attendee|attendance|rsvp|invite|invitation|event|party|dinner))/,
  /\bdelete (me|my (name|email|address|details|data|number|information|id|account))\b/,
  /\b(do not|don'?t|dont|never|no more|stop) (e-?mail|email|contact|message|mail|write to|send|ping|spam|disturb|bother)( to)? (me|us|my|anything|any more|more|again)\b(?!\s+(?:on|by|via|over|through)\s+(?:the\s+)?(?:phone|call|calls|sms|text|whatsapp|mobile|cell|landline))/,
  /\bno more (e-?mails?|messages?|mails?|reminders?|spam|invites?|invitations?)\b/,
  /\bleave (me|us) (alone|be)\b/,
  /\bgdpr\b/,
  /\b(do not|don'?t) (want|wish) (to )?(receive|get|hear)\b/,
  /\b(i )?(never )?(signed up|subscribed|asked for)\b[^.]{0,30}\b(this|these|your|any)\b[^.]{0,20}\b(e-?mails?|messages?|spam)\b/,
  /\b(report(?:ed|ing)?|marking|marked|mark) (this|you|it|your (e-?mails?|messages?)) as spam\b/,
  /\bthis is spam\b|\bstop spamming\b|\bspam (me|filter)\b/,
  /\b(mujhe|hamein|humein|mera|mere) (email|e-mail|mail|message|msg)\b[^.]{0,20}\b(mat|band|nahi karo|nahin karo)\b/,
  /\b(email|e-mail|mail|message|msg)( karna| bhejna| karo| bhejo)? (band|mat)\b/,
  /\b(mat|band) (karo|kijiye|kijiyega) ?(email|e-mail|mail|message|msg)?\b/,
  /\bmat (bhejo|bhejna|karna|karo|likho|likhna)\b/,
  /\bpareshan (mat|na) kar/,
  /^\s*(stop|unsubscribe|remove|cancel)[\s.!]*$/,
  /(?:^|[,.;!]\s*)(?:please )?stop[\s.!]*$/,
];

const SARCASM =
  /\b(yeah,? right|oh,? sure|as if|oh great|oh joy|how (lovely|nice|wonderful|exciting)\b[^.]{0,20}\bnot|just what i needed|can'?t think of anything (better|nicer)|sure,? because|totally,? because|i'?d (just )?(love|adore) to,? (on|at|for|because|spend)|wouldn'?t miss it for the world[^.]{0,30}(boring|not)|thrilled to be (spammed|emailed)|obviously not|lol no|haha no|\/s\b|what a (great|lovely|brilliant) idea[^.]{0,20}\bnot|do you (really )?think i'?d|why would i|in your dreams|good luck with that|ha ha|wow, another)\b/;

const FUTURE =
  /\b(next (time|year|one|event|round|occasion|edition|month)|another time|some other time|other occasion|future (events?|occasions?)|rain ?check|maybe later|another day|hope to see you (next|another|soon|at the next)|catch (you|up) (next|another|soon|later)|keep me (posted|in mind|on the list) for)\b/;

const BENIGN_HEDGE: RegExp[] = [
  /\b(not sure|unsure|don'?t know|do not know|no idea) (about|what|which|whether)? ?(the )?(food|menu|diet\w*|dish\w*|meal\w*|dress|parking|timings?|venue|route|cuisine)\b/g,
  /\b(might|may|could|will probably|probably will) (be|run|arrive|get there|come|reach|show up)( a (bit|little)| slightly| somewhat| just a bit| running)? (late|early|behind)\b/g,
  /\b(might|may|will|would|could) (have|need) to leave (a bit |a little |slightly )?(early|early on)\b/g,
  /\b(a (bit|little)|slightly|bit) (late|early)\b/g,
  /\bif you (need|have|want|can|could|would|like|require|are|don'?t mind|do not mind|may|happen to)\b/g,
  /\b(food|meals?|options?|menu|seating|seat|table|parking) (please )?if (possible|available|you can|it'?s possible)\b/g,
  /\bin case (you|there|of)\b/g,
  /\bif there'?s? (any|something|anything|a problem|an issue)\b/g,
  /\bif (it|that)'?s? (ok|okay|fine|alright|all right|no trouble|not too much trouble)\b/g,
];

const CONDITIONAL =
  /\b(provided|as long as|so long as|on (?:the )?condition|only if|unless|subject to|contingent|assuming)\b|\bif you (?:can |could |will |would )?(?:arrange|provide|guarantee|ensure|organi[sz]e|promise|confirm)\b/;

const HEDGE =
  /\b(maybe|perhaps|might|may(?!\s+\d)|not (?:so |too |that |entirely |totally |very |quite |really |completely |fully |100% )?sure|unsure|\d{1,3} ?percent|going to say|was going to|not certain|uncertain|don'?t know|do not know|no idea|let me (check|see|confirm|find out|think)|(will|'ll|shall) (try|let you know|confirm|check|get back|revert|update|see|think|inform|tell you|decide)|try(ing)? to (come|make|attend|join|be|get|swing|manage)|i'?ll see|we'?ll see|tentative(ly)?|depend(s|ing)?|can'?t (say|confirm|commit|promise|be sure|guarantee)|cannot (say|confirm|commit|promise|guarantee)|unable to (confirm|commit)|not able to (confirm|commit)|if\b|hopefully|hope to (make|come|be|attend|join)|should be able|probably|possibly|likely|fingers crossed|tbd|tba|50[/-]50|50 50|i guess|i suppose|undecided|not decided|not yet|can'?t promise|cannot promise|no promises?|no guarantee|wait and see|see how|see if|check (with|my|if|whether)|ask (my|the|him|her|them)|need to (check|ask|confirm|see|discuss|talk|think)|have to (check|ask|confirm|see|discuss|talk|think)|want to (check|think)|i (do not|don'?t) think|i think (i|we|so)|i feel (i|we)|not (very |really )?(likely|probable)|tough|tricky|iffy|doubtful|shayad|dekh(ta|ti|te|enge|ega|egi|unga|ungi|na)?\b|pata nahi|pata nhi|confirm kar(unga|ungi|enge|ke)|bata(unga|ungi|yenge|ta|ti)|koshish|try kar(unga|ungi|enge)|agar|mushkil|tentative|soch(ta|ti|na)?\b)\b/;

// A hedge that applies only to the extras ("might bring my wife") is not a hedge on coming.
const EXTRAS_HEDGE =
  /\b(maybe|perhaps|might|may|possibly|probably|likely|hopefully|will try to|try to|trying to|tentatively|thinking (of|about)|planning to|not sure (about|if|whether)|unsure (about|if|whether)|if (possible|allowed|ok|okay|permitted))\s+(also |even |possibly |be )?(an? )?(bring(ing)?|plus|\+|come with|coming with|have my|take|taking|accompanied|add)\b/g;

const FIRST_PERSON = /\b(i|i'm|i'll|i'd|i've|me|myself|we|we're|we'll|we'd|we've|us|our|ours|main|mai|mein|hum|humlog|mujhe|mera|meri|mere|humare|hamara)\b/;
const REL_WORDS =
  "better half|other half|significant other|wife|husband|spouse|partner|girlfriend|boyfriend|fiance|fiancee|fiancé|fiancée|bf|gf|friends?|colleagues?|coworkers?|co-workers?|mother|mom|mum|mummy|father|dad|papa|parents?|son|daughter|kids?|children|child|brothers?|sisters?|cousins?|boss|team|family|roommates?|neighbou?rs?|bff|bivi|biwi|patni|pati|beta|beti|bhai|behen|dost|dosts|bacche|bachche|baccha|bachha|in-laws?|mother-in-law|father-in-law|mil|fil|aunt|aunty|uncle|niece|nephew|grandma|grandpa|grandmother|grandfather|grandparents";
const POSSESSED_REL = new RegExp(`\\b(my|our|mera|meri|mere|humara|hamari|hamara)\\s+(?:\\w+\\s+)?(${REL_WORDS})\\b`, "g");
const THIRD_MARKERS = /^(?:no|not) for\b|^(?:(?:and|so|also|but|yes|no|unfortunately|sadly|sorry|actually|however|though|well|now|oh|alas)[,\s]+)*(?:(?:my|our|his|her|their)\s+\w+|he|she|they|someone|somebody|everyone else|the others)\b|\b(he|she|they|him|them)\s+(?:will|can|cannot|can't|won't|is|are|has|have|would|wo|isn't|aren't)\b|\b(?:instead|in his place|in her place)\b/;

const YES: RegExp[] = [
  /\b(yes|yep|yup|yeah|yea|yess+|yah|haan|haanji|han ji|haan ji|hanji|bilkul|zaroor|zarur|jaroor|pakka|pakka hai|sure thing|for sure|yes sure|affirmative|accepted|confirmed|i accept|we accept)\b/,
  /\b(definitely|absolutely|certainly|of course)\b(?!\s+(not|no|can'?t|cannot|won'?t|unable|never|__neg__))/,
  /^(y|ya|ji|ha|haa|han|yes)[\s,.!]*$/,
  /^(coming|attending)\b(?! from\b)/,
  /\b(?:all|both) (?:coming|attending|joining|there)\b/,
  /\bcount (?:(?:me|us) (?:and|&) (?:my|our) \w+|(?:my|our) \w+ (?:and|&) (?:me|us|i)|us)\b(?! out)/,
  /\b(i|we)('ll| will| shall|'d| would| am| are|'m|'re| can)?\s*(definitely |certainly |surely |absolutely |gladly |happily |totally |really |sure |also |both )?(be (there|attending|coming|present|joining|at it|in|able to (make|come|attend|join|be there))|come|attend|join|make it|show up|turn up|be joining|be attending)\b/,
  /\b(delighted|happy|pleased|glad|honou?red|thrilled|excited) to (accept|come|attend|join|be there|confirm|be a part|celebrate|see you)\b|\bwith (great )?pleasure\b/,
  /\b(count (me|us) (in|on)|i'?m in|we'?re in|i am in|we are in|put (me|us) down|sign (me|us) up|add (me|us)( to| in)|save (me|us) a (seat|spot|place)|reserve (me|us) (a |two |2 |\d )?(seat|spot|place|table)|rsvp:? ?(yes|y)|yes to the|attending|will be attending|be coming|am coming|are coming|is coming|i'?m coming|we'?re coming|will come|gonna be there|going to be there|see you (there|then|on|at|soon|all|guys)|looking forward to (seeing|meeting|the (event|evening|party|day|night|occasion|celebration)|it\b|being|attending|celebrating|catching|joining|having)|eagerly awaiting|excited (to|for)|happy to (come|attend|join|be there)|(would|'d) love to|love to (come|attend|join|be there|see)|i can (make it|come|attend|be there|join)|we can (make it|come|attend|be there|join)|confirm(ed|ing)? (my |our )?(attendance|presence|rsvp|seat|participation)|i confirm|we confirm|joining (you|us|the)|will join|i'?ll join|will attend|will be there|be there|i'?ll make it|will make it|i'?ll come|we'?ll come|see you)\b/,
  /\baa+ ?(unga|ungi|yenge|enge|yega|yegi|jaunga|jaungi|jayenge|jaenge|jayega|jayegi)\b/,
  /\b(aa|aa raha|aa rahi|aa rahe|aa ja|pahunch|pohoch|pahuch)\s*(raha|rahi|rahe|jaunga|jaungi|jayenge|jaenge|jayega|jayegi|jaoonga)?\s*(hoon|hu|hun|hain|hai|hoo)\b/,
  /\b(aa raha|aa rahi|aa rahe|aa jaunga|aa jaungi|aa jayenge|aa sakta hoon|aa sakti hoon|aa sakte hain|aana hai|milte hain|milenge|confirm hai|mera confirm|hamara confirm|pakka aa|zaroor aa|bilkul aa|aaunga|aaungi|aayenge|aayegi|aayega)\b/,
];

const NO: RegExp[] = [
  /\b(can'?t|cannot|can not|won'?t|couldn'?t|unable|not able)\s*[.,!]*\s*$/,
  /^not[\s.!,]*$/,
  /\b(hell no|no can do|it'?s a no|a big no|definitely not|absolutely not|certainly not|of course not|surely not|really can'?t|simply can'?t)\b/,
  /\b(can'?t|cannot|can not|won'?t|will not|unable to|not able to|not going to|aren'?t going to|isn'?t going to|am not going to|not gonna|couldn'?t|could not|will be unable to|am unable to|afraid i can'?t|wouldn'?t be able to|would not be able to|will not be able to|do not think i can|don'?t think i can)\b[^.!?]{0,30}\b(make it|make|attend|attending|come|coming|join|joining|be there|be able|be present|be at|show|turn up|go|manage|participate|be in|be with|do it|do that|be part|be a part|be around|make that|visit)\b/,
  /\bnot (be )?(attending|coming|joining|going|available|there|able to (make|attend|come|join)|making it|present|participating|in a position to)\b/,
  /\b(decline|declining|declined|regret(fully)? (to|that|i)|regrets|sorry to (miss|say|decline)|have to (miss|pass|decline|skip)|has to miss|must (miss|decline|pass)|will (have to )?(miss|skip|pass)|going to miss|give it a miss|giving it a miss|have to give (it|this) a miss|i'?ll pass|we'?ll pass|i will pass|pass on (this|it|the))\b/,
  /\b(count (me|us) out|i'?m out|we'?re out|i am out|we are out|include me out|leave me out|take me off the (guest )?list|remove me from the (guest|attendee|attendance|rsvp|invite|invitation)|cancel my (rsvp|attendance|reservation|seat)|no show)\b/,
  /\b(no,? thanks?|no thank you|nope|nah|not interested|not for me|not this time|no way|no chance|not possible|impossible|not feasible|isn'?t possible|is not possible|not happening|out of the question|not a chance|unfortunately,? (not|no)|sadly,? (not|no)|afraid not)\b/,
  /^(?:(?:no|n|nay|nope|nah)[\s,.!]*)+$/,
  /\b(?:none|neither|nobody|no one) of us\b[^.!?]{0,20}\b(?:can|could|will)\b[^.!?]{0,15}\b(?:make|come|attend|join|be there|go|manage|do)\b|\b(?:none|neither) of us (?:is |are )?(?:coming|attending|going|available|free)\b/,
  /^(nahi|nahin|nhi|nai)(?:[\s,.!]+(?:nahi|nahin|nhi|nai|yaar|ji|sir|bhai|sorry))*[\s,.!]*$/,
  /^(?:i'?m|i am|we'?re|we are) not\s*[.,!]*\s*$/,
  /^(?:(?:and|but|so)\s+)?(?:my|our|his|her)\s+[a-z-]+\s+(?:isn'?t|aren'?t|is not|are not|wasn'?t)\s*[.,!]*\s*$/,
  /^no for (?:my|his|her|our|the)\b/,
  /\b(can'?t|cannot|can not|won'?t|will not|unable to|not able to)\b[^.!?]{0,6}\bdo (?:it|this|that|the)\b/,
  /\b(do not|don'?t|did not|will not|would not|wouldn'?t|dont) (?:wish|want|plan|intend|care|feel like) to (?:attend|come|join|go|be there|make it|be part)\b/,
  /^no\s*[,.!]/,
  /\b(nahi|nahin|nhi|nai)\b[^.!?]{0,25}\b(aa|aa\w+|a\s?sak\w*|aunga|aungi|pahunch\w*|ho (sak|pa)\w*|jaa\w*|ja (sak|pa)\w*|attend\w*|join\w*|pa(un|ye|y)\w*|sak(ta|ti|te)|aana|aa\s?paa\w*|hoga|ho pa\w*)\b/,
  /\b(aa|aau\w*|aay\w*|aana|jaa\w*|pahunch\w*|attend\w*|sak(ta|ti|te)|pa(unga|ungi|yenge|yega|yegi)|ho (sakta|payega|payegi))\b[^.!?]{0,15}\b(nahi|nahin|nhi)\b/,
];

const SOFT_NO =
  /\b(other plans|already (have|got) plans|prior (commitment|engagement)|previous (commitment|engagement)|have a clash|clash|out of (town|station|the country|city)|travell?ing|abroad|not in (town|india|the city|the country)|on a trip|have exams?|on leave|will be away|am away|are away|busy that|busy on|busy then|already booked|double.?booked|conflict|bereavement|unwell|sick|ill\b|not feeling well)\b/;

const QUESTION_START = /^(?:(?:can|could|may|is|are|do|does|did|will|would|shall|should|has|have)\s+(?:i|we|you|there|it|they|he|she|the|this|that|anyone|anybody|my|our|a|an)\b|(?:what|where|when|how|which|who|why|whose)\b)/;

const SUBST = /\b(instead|in my place|in place of me|on my behalf|replace (me|us)|my (place|stead)|send (him|her|someone|somebody|my \w+)|someone else (will|is going to|would)|represent(ing)? (me|us))\b/;

// A bare affirmation that answers the RSVP question ("sure", "sounds good", "will do"): coming, but with less confidence.
const WEAK_YES = /^(?:(?:ok|okay|yes|yeah|yep|yup),? )?(?:sure|sure thing|sounds (?:good|great|perfect|fine)|will do|happy to|glad to|of course|why not|absolutely|definitely)(?: (?:thanks|thank you|will do|see you))?[\s,.!]*$/;

const BRING_NEGATED = /\b(not|n't|never|cannot|without|unable|no)\b[^.]{0,18}\bbring/;

// ------------------------------------------------------------------ clause classification

type Kind = "YES" | "WEAK_YES" | "NO" | "HEDGE" | "THIRD_YES" | "THIRD_NO" | "QUESTION" | "FUTURE" | "SOFT_NO" | "NEUTRAL";

interface Clause {
  text: string;
  kind: Kind;
}

function splitClauses(t: string): string[] {
  return t
    .split(/(?<=[.!?;])\s+|\s+(?=(?:but|however|though|although|except|unless|whereas)\b)|(?<=,)\s+(?=(?:and\s+)?(?:i|we|my|our|he|she|they)\b)|(?<=,)\s+(?=(?:no|not) for\b)/)
    .map((c) => c.replace(/^[\s,.!?;-]+|[\s.!?;-]+$/g, "").trim())
    .filter((c) => c.length > 0);
}

function thirdPartySubject(clause: string): boolean {
  const stripped = clause.replace(POSSESSED_REL, " REL ");
  return !FIRST_PERSON.test(stripped) && THIRD_MARKERS.test(clause);
}

function removeBenign(c: string): string {
  let out = c;
  for (const re of BENIGN_HEDGE) out = out.replace(re, " ");
  return out;
}

function classify(clause: string): Kind {
  const isQuestion = /\?\s*$/.test(clause) || QUESTION_START.test(clause);
  const c = clause.replace(/\?+$/, "").trim();
  if (FUTURE.test(c)) return "FUTURE";
  if (isQuestion && !YES.some((re) => re.test(c)) && !NO.some((re) => re.test(c))) return "QUESTION";
  if (isQuestion) return "QUESTION";
  const cleaned = removeBenign(c).replace(EXTRAS_HEDGE, " bring ");
  if (CONDITIONAL.test(c) || HEDGE.test(cleaned) || /(?<![\d.])(?!100\s?%)\d{1,2}(?:\.\d+)?\s?%/.test(cleaned)) return "HEDGE";
  const ack = c.replace(/\b(yes|yeah|yep|ok|okay|sure)?[, ]*(i |we )?(have |had )?(got|received|read|saw|seen|noted)( it| your| the| this| that)?[^.]{0,25}\b(e-?mails?|mails?|messages?|invites?|invitations?|notes?)\b/g, " ");
  const no = NO.some((re) => re.test(ack));
  const withoutNo = NO.reduce((acc, re) => acc.replace(new RegExp(re.source, "g"), " __neg__ "), ack);
  const yes = YES.some((re) => re.test(withoutNo));
  const third = thirdPartySubject(c);
  if (no && !yes) return third ? "THIRD_NO" : "NO";
  if (yes && !no) return third || SUBST.test(c) ? "THIRD_YES" : "YES";
  if (yes && no) return third ? "THIRD_NO" : "HEDGE"; // contradiction inside one clause: not trustworthy
  if (!third && !BRING_NEGATED.test(c) && IMPLIED_BRING.test(c) && !new RegExp(EXTRAS_HEDGE.source).test(c)) return "YES";
  if (!third && WEAK_YES.test(c.replace(/\s+/g, " ").trim())) return "WEAK_YES";
  if (SOFT_NO.test(c)) return "SOFT_NO";
  return "NEUTRAL";
}

// ------------------------------------------------------------------ extras

const REL_SINGULAR = new Set([
  "wife", "husband", "spouse", "partner", "girlfriend", "boyfriend", "fiance", "fiancee", "fiancé", "fiancée", "bf", "gf", "friend", "colleague", "coworker", "co-worker", "mother", "mom", "mum", "mummy", "father", "dad", "papa", "son", "daughter", "kid", "child", "brother", "sister", "cousin", "boss", "roommate", "neighbour", "neighbor", "bff", "bivi", "biwi", "patni", "pati", "beta", "beti", "bhai", "behen", "dost", "baccha", "bachha", "mother-in-law", "father-in-law", "mil", "fil", "aunt", "aunty", "uncle", "niece", "nephew", "grandma", "grandpa", "grandmother", "grandfather", "baby", "date", "guest", "person", "someone", "somebody", "teammate", "half",
]);
const REL_PLURAL = new Set([
  "friends", "colleagues", "coworkers", "co-workers", "parents", "kids", "children", "brothers", "sisters", "cousins", "dosts", "bacche", "bachche", "in-laws", "in-law", "grandparents", "guests", "people", "persons", "adults", "family", "team", "roommates", "neighbours", "neighbors", "relatives", "others", "folks", "siblings", "sons", "daughters", "babies", "teammates", "members", "log",
]);
const NOT_BARE = new Set(["person", "date", "guest", "team", "baby", "child"]);
const VAGUE_DET = /^(few|a few|several|some|many|a couple of|couple of|a couple|couple|lots of|bunch of|a bunch of|a lot of|more)$/;

const NOUN_ALT = [...REL_SINGULAR, ...REL_PLURAL].map((w) => w.replace(/[-]/g, "\\-")).sort((a, b) => b.length - a.length).join("|");
// "will bring my wife", "bringing 2 colleagues", "coming with my husband and kid": a commitment to bring named people is a yes.
const IMPLIED_BRING = new RegExp(`\\b(?:bring(?:ing)?|brings|coming with|come with|accompanied by|joined by|arriving with|attending with)\\s+(?:along\\s+)?(?:(?:my|our|a|an|the|another|one|${NUM_RE})\\s+)*(?:${NOUN_ALT})\\b`);
const MENTION_RE = new RegExp(
  `\\b(?:(my|our|his|her|their|a|an|the|one|another|some|few|several|many|a couple of|couple of|a few|a bunch of|lots of|mera|meri|mere|humare|hamare|apna|apne)\\s+)?(?:(${NUM_RE})\\s+)?(?:(?:other|more|extra|additional|little)\\s+)?(${NOUN_ALT})\\b(?!'s)(?!\\s+(?:list|count|number))`,
  "g",
);
const INCLUDE_CONTEXT =
  /\b(bring|bringing|brings|brought|with|plus|along|accompan\w*|join\w*|taking|take|and|also|too|as well|bhi|saath|sath|leke|lekar|aur|has|have|having|coming|come|will be|there|aayegi|aayega|aayenge|aaenge|aaegi|aaega|ke saath|me and|us and|\+)\b|[,&+]/;

interface Extras {
  count: number | null; // null = ambiguous
  ambiguous: boolean;
  explicitZero: boolean;
  total: number | null; // party size when stated
}

function numberAfterTrigger(t: string): { sum: number; rest: string } {
  let sum = 0;
  let rest = t;
  // "plus one", "+2", "plus 3"
  rest = rest.replace(new RegExp(`(?:\\bplus\\s+|(?<![\\w])\\+\\s?)(${NUM_RE})(?!\\d)(?!\\s?\\d)(?:\\s+(?:more|extra|guests?|people|persons|pax|adults|other))?`, "g"), (m, n: string) => {
    const v = toNumber(n);
    if (v !== null && !/^\+\s?\d{3,}/.test(m)) sum += v;
    return " ";
  });
  rest = rest.replace(new RegExp(`\\b(?:(?:extra|additional|more|other)\\s+)?(?:people|guests?|persons|plus[- ]?ones?|companions?|attendees)\\s*[:=]\\s*(${NUM_RE})\\b(?!\\s?(?:am|pm|:))`, "g"), (_m, n: string) => {
    const v = toNumber(n);
    if (v !== null) sum += v;
    return " ";
  });
  rest = rest.replace(new RegExp(`\\b(${NUM_RE})\\s+(?:more|extra|additional|other)(?:\\s+(?:people|persons|guests?|friends?|kids?|children|adults|pax|ones?))?\\b`, "g"), (_m, n: string) => {
    const v = toNumber(n);
    if (v !== null) sum += v;
    return " ";
  });
  rest = rest.replace(/\b(?:an|one|1)\s+(?:extra|additional)(?:\s+(?:person|guest|seat|people))?\b/g, () => {
    sum += 1;
    return " ";
  });
  rest = rest.replace(new RegExp(`\\b(?:bring(?:ing)?|brings|accompanied by|will bring)\\s+(${NUM_RE})\\b(?!\\s*(?:am|pm|:|st|nd|rd|th|%|\\d|hours?|minutes?|bottles?|cakes?|dishes))`, "g"), (_m, n: string) => {
    const v = toNumber(n);
    if (v !== null) sum += v;
    return " ";
  });
  return { sum, rest };
}

function extractExtras(text: string, extrasHedged: boolean, weSubject: boolean, hasDietInClause: (c: string) => boolean): Extras {
  let t = ` ${text} `;
  let ambiguous = extrasHedged;
  let explicitZero = false;
  let total: number | null = null;
  const totals: number[] = [];

  // odd numbers: negative, fractional, ranges ("2 or 3 people") and absurd words are never guessed
  if (/(?<=\s|^)[-−]\d|\b(negative|minus|infinity|infinite|half a|zillion|million|thousand)\b|\d\.\d/.test(t) || new RegExp(`\\d\\s?(?:-|to|or)\\s?\\d{1,2}\\s+(?:people|persons|guests?|friends?|kids|of us|extra|more|colleagues|pax)`).test(t)) ambiguous = true;

  // a vague head-count of the party: "a few of us", "a bunch of us", "we will all come"
  if (/\b(?:a few|few|bunch|couple|group|some|several|many|lots|most|all|rest) of us\b|\bwe (?:will |'ll |are |'re )?all\b|\ball of us\b(?!\s+(?:are |is )?(?:veg|vegan|jain|halal|gluten))/.test(t) && !/\b(?:\d+|two|three|four|five|six)\b/.test(t)) ambiguous = true;

  // explicit zero
  const zero =
    /\b(just|only) (me|myself|i)\b(?!\s*(and|&|\+|with|plus)\b)(?!\s*,\s*(and |my |our |plus |\+|with ))|\bby myself\b|\bon my own\b|\bcoming alone\b|\b(will be|i'?ll be|i am|i'?m) (coming )?(alone|solo)\b|\bsolo\b|\balone\b|\bno (plus one|\+1|guests?|extras?|one else|additional|company|kids)\b|\b(nobody|no one|noone) else\b|\bwithout (a |any |my )?(plus one|guest|partner|spouse|company|wife|husband|kids|family)\b|\bnot bringing (anyone|anybody|any ?one|a plus one|a guest|anybody else|my)\b|\bnot (bringing|having) (a )?(plus|guest|anyone)\b|\bjust one (seat|of us)\b|\bone seat\b|\bsingle seat\b|\bonly one\b|\b(?:zero|nil|0|no) (?:extra |additional )?(?:guests?|people|persons|plus[- ]?ones?|extras?)\b|\bakela\b|\bakeli\b|\bkhud hi\b|\bleaving the kids\b|\bkids (are|will be) at home\b/;
  if (zero.test(t)) {
    explicitZero = true;
    t = t.replace(new RegExp(zero.source, "g"), " ");
  }

  // party totals that include the guest
  const grab = (re: RegExp) => {
    t = t.replace(re, (_m, n: string) => {
      const v = toNumber(n);
      if (v !== null) totals.push(v);
      return " ";
    });
  };
  grab(new RegExp(`\\b(?:party|group|family|table|booking|reservation|team|bunch) (?:of|for) (${NUM_RE})\\b(?!\\s*(?:more|extra))`, "g"));
  grab(new RegExp(`\\b(?:we(?:'re| are| will be|'ll be| would be|'d be| shall be)|count us(?: as| in for)?|there will be|there'?ll be|total(?: of)?|in all|hum(?: log)?|all together|altogether)\\s+(?:just |only |about |around |approximately |roughly )?(${NUM_RE})\\b(?:\\s+log\\b)?(?!\\s*(?:more|extra|additional|\\d|am|pm|:))`, "g"));
  grab(new RegExp(`\\b(${NUM_RE})\\s+(?:of us(?!\\s+(?:are |is |need |eat |will need |want |prefer |have |has )?(?:veg|vegan|jain|halal|gluten|diabet|allerg|egg|dairy|lactose|nut|shellfish|no ))|in total|people in total|persons in total|altogether|in all|log aayenge|log hain)\\b`, "g"));
  t = t.replace(/\b(?:the )?(?:two|both|pair) of us\b(?!\s+(?:are |is |need |eat |will need |want |prefer |have |has )?(?:veg|vegan|jain|halal|gluten|diabet|allerg|egg|dairy|lactose|nut|shellfish|no ))|\b(?:hum |ham )?(?:dono|donon)\b/g, () => {
    totals.push(2);
    return " ";
  });
  t = t.replace(/\bwe (?:will |'ll |are |'re |shall )?both\b/g, () => {
    totals.push(2);
    return " ";
  });
  grab(new RegExp(`\\b(?<!extra |more |another |additional )(${NUM_RE})\\s+seats?\\b`, "g"));
  grab(new RegExp(`\\b(?:for|table for|seats? for)\\s+(${NUM_RE})\\s+(?:people|persons|pax|adults|guests)\\b`, "g"));
  const normTotals = totals;
  if (new Set(normTotals).size > 1) ambiguous = true;
  else if (normTotals.length > 0) total = normTotals[0] ?? null;

  // "Extra people: 2", "Guests = 1": a labelled answer
  let counted = 0;
  t = t.replace(new RegExp(`\\b(?:(?:extra|additional|more|other)\\s+)?(?:people|guests?|persons|plus[- ]?ones?|companions?|attendees)\\s*[:=]\\s*(${NUM_RE})\\b(?!\\s?(?:am|pm|:))`, "g"), (_m, n: string) => {
    const v = toNumber(n);
    if (v !== null) counted += v;
    return " ";
  });

  // named people: relation mentions
  let sawMention = false;
  let prevCounted = false;
  const countedGroups = new Set<string>();
  t = t.replace(MENTION_RE, (m: string, det: string | undefined, num: string | undefined, noun: string, offset: number) => {
    const before = t.slice(Math.max(0, offset - 45), offset);
    const clauseStart = Math.max(before.lastIndexOf("."), 0);
    const ctx = before.slice(clauseStart);
    const bareNeedsList = !det && !num;
    const plural = REL_PLURAL.has(noun);
    // a bare singular noun ("per person", "date") only counts inside a list ("my wife and son")
    if (bareNeedsList && !plural && NOT_BARE.has(noun)) return m;
    // "my" before "family/team" etc. and singular nouns used as the guest's own description ("my friend circle") are not people
    sawMention = true;
    const after = t.slice(offset + m.length, offset + m.length + 48);
    const inclusion =
      INCLUDE_CONTEXT.test(ctx) ||
      /^[^.]{0,30}?\b(is|are|will be|'ll be|will)\s+(also\s+)?(coming|joining|attending|there|with me|join|come|attend|be there|accompany)\b/.test(after) ||
      /^\s*(and (i|me|myself)\b|bhi|also|too|as well|is coming|are coming|will (come|join|be|attend)|will also|aayegi|aayega|aayenge|aaenge|joins?|joining|attending|coming)\b/.test(after) ||
      hasDietInClause(t.slice(Math.max(0, offset - 30), offset + m.length + 40));
    const n = toNumber(num);
    let add: number | null;
    if (plural) {
      if (n !== null) add = n;
      else if (det && VAGUE_DET.test(det)) add = null;
      else add = null;
    } else {
      add = n !== null ? n : det && VAGUE_DET.test(det) ? null : 1;
    }
    if (noun === "family" || noun === "team") add = n !== null ? n : null;
    // "my wife and 2 kids ... 1 kid is allergic": a later mention that is only a diet remark about people already counted
    const group = noun.replace(/s$/, "").replace(/^(child|children|kid|baccha|bachha|bacche|bachche)$/, "kid");
    const onlyDiet = !INCLUDE_CONTEXT.test(ctx) && hasDietInClause(t.slice(Math.max(0, offset - 30), offset + m.length + 40));
    if (onlyDiet && countedGroups.has(group)) return " ";
    if (!inclusion) {
      // "hi friend" is a greeting; "my kids" or "some friends" with no sign of coming is worth one question.
      if (plural || det) ambiguous = true;
      return " ";
    }
    if (add === null) ambiguous = true;
    else {
      counted += add;
      prevCounted = true;
      countedGroups.add(group);
    }
    return " ";
  });

  // numbers attached to bring / plus / more
  const num = numberAfterTrigger(t);
  counted += num.sum;
  t = num.rest;

  // "bringing someone/my X" where X is not a known person word and not an object
  if (counted === 0 && total === null && !explicitZero) {
    if (/\bbring(?:ing)?\s+(?:along\s+)?(?:my|our|the|a|an|some)\s+(?!own\b|gift|dessert|food|wine|drink|cake|appetite|camera|flowers?|laptop|car|dish|bag|good|best|sweet|dancing|a game|games?|speaker|music|snacks?|water|bottle|dogs?|cats?|pets?|puppy|puppies)\w+/.test(t)) ambiguous = true;
  }

  // a number left over that nothing explained ("yes 1", "q2: 1"): the writer meant something, we do not know what
  if (counted === 0 && total === null && !explicitZero && !ambiguous) {
    const rest = t
      .replace(new RegExp(`\\b(?:${NUM_RE})\\s+(?:of us\\s+)?(?:${DIET_WORD})\\b`, "g"), " ")
      .replace(/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?\b/g, " ")
      .replace(/\b\d{1,2}(?::\d\d)?\s?(?:am|pm|a\.m\.|p\.m\.|o'clock|hrs?|hours?|minutes?|mins?|min|days?|weeks?|years?|yrs?|percent|%|km|kms|mins)\b|\b\d{1,2}:\d\d\b|\b(?:at|by|around|till|until|after|before|from)\s+\d{1,2}\b|\d{1,2}(?:st|nd|rd|th)\b|\d+%/g, " ");
    if (/(?:^|\s\.\s|:\s*|\b(?:yes|yep|yeah|yup|sure|ok|okay|y)[\s,:;-]+)(?:\d{1,2}|-?\s?\d{1,2})(?=\s*(?:\.|$|\s\.\s))/.test(rest) && !/(?:^|[\s,:;-])0(?=\s*(?:\.|$))/.test(rest)) ambiguous = true;
  }

  // "we" as the subject of the yes, with no count at all
  if (weSubject && counted === 0 && total === null && !explicitZero && !sawMention) ambiguous = true;

  // conflicts
  let result: number | null = counted;
  if (total !== null) {
    const implied = Math.max(0, total - 1);
    if (counted > 0 && counted !== implied && !ambiguous) ambiguous = true;
    result = implied;
  }
  if (explicitZero && counted > 0) ambiguous = true;
  if (ambiguous) result = null;
  if (result !== null && result > MAX_EXTRA_SEATS) {
    ambiguous = true;
    result = null;
  }
  return { count: result, ambiguous, explicitZero, total };
}

// ------------------------------------------------------------------ dietary

/** dietary.ts matches "vegetarian" but not "vegetarians"; singularise first so "2 vegetarians" is read. */
function labelsOf(text: string): ReturnType<typeof extractDietaryLabels> {
  return extractDietaryLabels(text.replace(/\b(vegetarian|vegan|jain|celiac|coeliac|diabetic)s\b/g, "$1").replace(/\bveg[aei]?t[aei]?r[ia]?ans?\b/g, "vegetarian"));
}

const DIET_WORD =
  "vegetarians?|veg[aei]?t[aei]?r[ia]?ans?|veggies?|veggie|veg|vegans?|vegan|jains?|jain|halal|gluten[- ]free|celiacs?|coeliacs?|egg(?:less|[- ]free)|dairy[- ]free|lactose[\\w -]{0,12}|diabetics?|diabetic|nut[- ]?allerg\\w*|peanut[\\w -]{0,10}|shellfish[\\w -]{0,10}|pure[- ]veg|satvik|sattvic";
const OTHER_DIET_RE = /\b(kosher|pesc[ae]tarian|eggetarian|ovo[- ]?vegetarian|lacto[- ]?vegetarian|keto|paleo|low[- ]carb|low[- ]salt|low[- ]sodium|soy[- ]free|corn[- ]free|egg allergy|fish allergy|sesame allergy|mustard allergy|don'?t eat (?:mushrooms?|fish|seafood|eggs?|onions?|garlic|chicken|lamb|mutton)|no (?:mushrooms?|fish|seafood|chicken|lamb|mutton))\b/;
const DIET_RE = new RegExp(`\\b(?:${DIET_WORD})\\b`, "g");
const PARTY_WORDS =
  /\b(all of us|we are all|we're all|we all|we both|both of us|both|everyone|everybody|each of us|all|for all|for both|for us|sab|sabhi|sabke|saare|hum sab|hum log|the whole (family|party|group)|whole family|entire family)\b/;
const WE_DIET = /\b(we are|we're|we'?re|we'll|we will|we need|we eat|we both|we all|hum|humlog|ours|for us)\b/;
const THIRD_DIET_SUBJECT = new RegExp(`\\b(my|our|his|her|the|mera|meri|mere)\\s+(?:\\w+\\s+)?(${REL_WORDS})\\b`);
const NO_DIET =
  /\b(no|nothing|not|don'?t have|doesn'?t have|do not have|without|zero|none|nil)\s+(?:any\s+|special\s+|particular\s+|real\s+)?(dietary|diet|food|special|allerg\w*|restrictions?|preferences?|requirements?|needs?|issues?)\b|\beat (anything|everything)\b|\banything (is|works|goes)\b|\bnot (a )?(fussy|picky)\b|\bno (fuss|preference)s?\b|\bnon[- ]?veg(etarian)?( is| are)? (fine|ok|okay|good|great)\b/;

function dietSegments(text: string): string[] {
  return text
    .split(/(?<=[.;!])\s+|,\s*|\s+(?:but)\s+|\s+and\s+(?=(?:my|his|her|our|the|she|he|they|mera|meri|mere|[a-z]+\s+(?:is|are|needs?|eats?|doesn'?t|does not|don'?t))\b)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function readDietary(clausesText: string[], partySize: number | null): DietaryItem[] {
  const text = clausesText.join(" . ");
  const hasOtherRestrictionAfter = /\b(except|but|apart from|other than)\b/.test(text);
  if (NO_DIET.test(text) && !hasOtherRestrictionAfter && labelsOf(text).length === 0) return [];
  const sums = new Map<string, number>();
  const notes = new Map<string, string>();
  const bump = (label: string, n: number, note?: string) => {
    sums.set(label, (sums.get(label) ?? 0) + n);
    if (note && !notes.has(label)) notes.set(label, note);
  };
  for (const seg of dietSegments(text)) {
    const negated = seg
      .replace(/\b(not|isn'?t|aren'?t|don'?t|doesn'?t|never)\s+(a\s+|an\s+)?(vegetarian|vegan|veg|veggie|jain|halal)\b/g, " ")
      .replace(/\bnon[- ]?veg(etarian)?\b/g, " ");
    const labels = labelsOf(negated);
    const otherNotes: string[] = [];
    const allergic = /\ballergic (?:to|towards?) ([a-z][a-z ,&-]{1,40}?)(?=$| and | but | ,|\.)/.exec(negated);
    if (allergic?.[1] && labelsOf(allergic[1]).length === 0 && normaliseDietaryLabel(`allergic to ${allergic[1]}`) === "other") otherNotes.push(`allergic to ${allergic[1].trim()}`);
    const noFood = /\bno (onions?|garlic|mushrooms?|soy|sesame|corn|tomato(es)?|spicy|spice|chilli|chili|fish|seafood|eggs|alcohol)\b(?:\s*(?:,|and|\/|&)?\s*(?:no\s+)?(onions?|garlic|mushrooms?|soy|sesame|corn|chilli|chili))*/.exec(negated);
    if (noFood && labelsOf(noFood[0]).length === 0) otherNotes.push(noFood[0].trim());
    const otherDiet = OTHER_DIET_RE.exec(negated);
    if (otherDiet && otherNotes.length === 0) otherNotes.push(otherDiet[0].trim());
    if (labels.length === 0 && otherNotes.length === 0) continue;

    // how many people does this segment speak for?
    let n: number | null = null;
    const explicit = new RegExp(`\\b(${NUM_RE})\\s+(?:of us\\s+(?:are |is |need |eat |will need |want )?)?(${DIET_WORD})\\b`).exec(negated);
    const trailing = new RegExp(`\\b(?:${DIET_WORD})\\b[^.]{0,25}?\\b(?:for|x|×)\\s*(${NUM_RE})\\b(?!\\s*(?:am|pm|:))`).exec(negated);
    if (explicit?.[1]) n = toNumber(explicit[1]);
    else if (trailing?.[1]) n = toNumber(trailing[1]);
    else if (new RegExp(`\\b(${NUM_RE})\\s+of us\\b`).test(negated)) n = toNumber(new RegExp(`\\b(${NUM_RE})\\s+of us\\b`).exec(negated)?.[1]);
    else if (/\b(both|dono|donon)\b/.test(negated) && !/\b(all|everyone|everybody|sab|sabhi)\b/.test(negated)) n = 2;
    else if (PARTY_WORDS.test(negated) || WE_DIET.test(negated)) n = partySize ?? 1;
    else {
      const third = THIRD_DIET_SUBJECT.exec(negated.replace(DIET_RE, " "));
      if (third?.[2] && REL_PLURAL.has(third[2])) n = partySize !== null && partySize > 1 ? partySize - 1 : 1;
    }
    const people = Math.max(1, n ?? 1);
    for (const label of labels) bump(label, people);
    for (const note of otherNotes) bump("other", people, note);
  }
  const items: DietaryItem[] = [];
  for (const [label, count] of sums) {
    const capped = partySize !== null ? Math.min(count, partySize) : count;
    const note = notes.get(label);
    items.push(note ? { label, count: Math.max(1, capped), note } : { label, count: Math.max(1, capped) });
  }
  return items;
}

// ------------------------------------------------------------------ the reader

function build(intent: Intent, extraSeats: number | null, ambiguous: boolean, dietary: DietaryItem[], confidence: number, rationale: string): Reading {
  return { intent, extraSeats, extraSeatsAmbiguous: ambiguous, dietary, confidence, source: "rules", rationale };
}

const unclear = (why: string): Reading => build("UNCLEAR", null, false, [], 0.4, why);

/** Opt-out phrases, tested on normalised text, ignoring ones that are negated ("please don't remove me"). */
export function hasOptOut(raw: string): boolean {
  const t = prepare(normalise(raw));
  for (const re of OPT_OUT) {
    const g = new RegExp(re.source, "g");
    let m: RegExpExecArray | null;
    while ((m = g.exec(t)) !== null) {
      const before = t.slice(Math.max(0, m.index - 14), m.index);
      if (/\b(don'?t|do not|never|not|please don'?t|no need to)\s*(ever |please )?$/.test(before) && !/\b(don'?t|do not|never)\b/.test(m[0])) continue;
      return true;
    }
  }
  return false;
}

/** Source code, SQL or templates pasted as a "reply". A quoted "yes" inside them is not a yes. */
const CODEISH =
  /\b[a-z_]\w*\([^)]{0,80}\)\s*[;{]|\b\w+\.\w+\(|=>|\b(?:var|let|const)\s+\w+\s*=|\bdef\s+\w+\(|\bimport\s+\w+\s+from\b|#include\b|<\?php|\{\s*"\w+"\s*:|\b(?:select|delete)\b[^.\n]{0,60}\bfrom\b|\b(?:drop|alter|truncate)\s+table\b|\binsert\s+into\b|\{\{.*\}\}|\$\{.*\}/i;

const MISDIRECTED = /\bwrong (person|email|address|number|recipient|guest|guy|girl|contact)\b|\bnot the (right|intended) (person|recipient|guest)\b|\bnot (the )?(person|guest) you (are looking|mean)\b|\bwho (is|are) (this|you)\b|\bhow did you get my (e-?mail|number|address|details)\b|\bi am not [a-z]+\b[^.]{0,15}\b(you|your)\b|\bi'?m not (?!(?:veg\w*|vegan|jain|halal|gluten|fussy|picky|sure|late|going|coming|able|available|free|hungry|allergic|drinking|a|an|the)\b)\w+(,|\.|$)/;

export type RulesCause =
  | "empty"
  | "opt_out"
  | "auto_reply"
  | "misdirected"
  | "injection"
  | "code"
  | "sarcasm"
  | "long"
  | "hedge"
  | "mixed"
  | "declining"
  | "third_yes"
  | "question"
  | "soft_no"
  | "none"
  | "coming";

export interface RulesAnalysis {
  reading: Reading;
  /** Why the reader decided what it did. The cross-check in reader.ts treats some causes as a veto on a model YES. */
  cause: RulesCause;
  /** True when the reply gave explicit evidence about extras (a number, a relation, "just me"). */
  extrasEvidence: boolean;
}

const done = (reading: Reading, cause: RulesCause, extrasEvidence = false): RulesAnalysis => ({ reading, cause, extrasEvidence });

export function analyseWithRules(input: ReadInput): RulesAnalysis {
  const raw = typeof input.replyText === "string" ? input.replyText : "";
  const hadPositiveEmoji = /[\u{1F44D}\u{2705}\u{1F389}\u{1F64C}\u{1F44F}\u{1F60A}]/u.test(raw);
  const text = prepare(normalise(raw));
  if (!text || !/[\p{L}\p{N}]/u.test(text)) {
    return done(unclear(hadPositiveEmoji ? "Only an emoji, no clear answer." : "The reply was empty or had no readable words."), "empty");
  }

  if (hasOptOut(raw)) return done(build("OPT_OUT", null, false, [], 0.97, "The guest asked not to be contacted."), "opt_out");
  if (looksLikeAutoReplyText(raw)) return done(build("AUTO_REPLY", null, false, [], 0.9, "This reads like an automatic reply, not a person answering."), "auto_reply");
  if (scanInjection(raw).flagged) return done(unclear("The reply contains text that tries to instruct the reader, so it was not trusted."), "injection");
  if (CODEISH.test(raw)) return done(unclear("The reply looks like code or a query, not an answer, so it was not trusted."), "code");
  if (MISDIRECTED.test(text)) return done(unclear("The reply says it was sent to the wrong person or asks who we are, so it is not an answer."), "misdirected");
  if (SARCASM.test(text)) return done(unclear("The reply sounds sarcastic, so the answer is not clear."), "sarcasm");
  if (text.length > 1500 && !/\b(yes|no|coming|attend|can'?t|won'?t|decline|haan|nahi)\b/.test(text)) return done(unclear("A long reply with no clear answer."), "long");

  const extrasHedgedGlobal = new RegExp(EXTRAS_HEDGE.source).test(text);
  const clauses: Clause[] = splitClauses(text).map((c) => ({ text: c, kind: classify(c) }));
  const has = (k: Kind) => clauses.some((c) => c.kind === k);

  if (has("HEDGE")) return done(unclear("The reply is hedged (maybe, will try, depends or similar)."), "hedge");
  const weakOnly = !has("YES") && has("WEAK_YES");
  const yes = has("YES") || has("WEAK_YES");
  const no = has("NO");
  // "yes no", "yes and no", "yes but also no": a bare yes followed by a bare closing no contradicts itself.
  if (/\b(yes|yeah|yep|yup|sure)\b[\s,.;:!-]*((but|and|or|though|however|also|then|actually|wait|hmm|um|oh|sorry)\b[\s,.;:!-]*)*\bno\b[\s.!?]*$/.test(text)) {
    return done(unclear("The reply contains both a yes and a no."), "mixed");
  }
  if (yes && no) return done(unclear("The reply contains both a yes and a no."), "mixed");
  if (no) return done(build("DECLINING", null, false, [], 0.88, "The guest says they cannot or will not attend."), "declining");

  const forExtras = clauses
    .filter((c) => c.kind !== "NO" && c.kind !== "THIRD_NO" && c.kind !== "FUTURE")
    .map((c) => c.text.replace(/\?+$/, ""))
    .reduce((acc, c) => (acc === "" ? c : acc.endsWith(",") ? `${acc} ${c}` : `${acc} . ${c}`), "");
  const weSubject = clauses.some((c) => (c.kind === "YES" || c.kind === "WEAK_YES") && /\b(we|we'?(ll|re|d)|hum|humlog|humare|hamare)\b/.test(c.text)) ||
    (clauses.some((c) => c.kind === "YES" || c.kind === "WEAK_YES") && clauses.some((c) => c.kind === "NEUTRAL" && /^(?:we|we'?(?:ll|re|d)) (?:will |would |shall |'ll |are |'re )?(?:all |definitely |surely |gladly |both )?(?:come|attend|join|be there|make it|be coming|be attending)\b/.test(c.text)));
  const dietInClause = (s: string) => labelsOf(s).length > 0;

  let impliedYes = false;
  if (!yes) {
    // After the one clarifying email, a reply that only says who is coming ("just me", "2 of us") answers it.
    if (input.afterClarification && !has("THIRD_YES") && !has("SOFT_NO")) {
      const probe = extractExtras(forExtras, extrasHedgedGlobal, false, dietInClause);
      if (probe.explicitZero || (probe.count !== null && probe.count > 0) || probe.total !== null) impliedYes = true;
    }
    if (!impliedYes) {
      if (has("THIRD_YES")) return done(unclear("Someone else may attend, but the guest did not say they are coming."), "third_yes");
      if (has("QUESTION")) return done(unclear("The guest asked a question without answering."), "question");
      if (has("SOFT_NO")) return done(unclear("The guest mentions a possible clash but does not clearly decline."), "soft_no");
      return done(unclear("No clear yes or no in the reply."), "none");
    }
  }

  // COMING: count the people and read dietary needs from the clauses that are not questions or declines of others.
  const forDiet = clauses.filter((c) => !["NO", "THIRD_NO", "FUTURE", "THIRD_YES", "QUESTION"].includes(c.kind)).map((c) => c.text);
  const extras = extractExtras(forExtras, extrasHedgedGlobal, weSubject, dietInClause);
  const partySize = extras.count !== null ? extras.count + 1 : extras.total;
  const dietary = readDietary(forDiet, partySize);
  const evidence = extras.explicitZero || (extras.count !== null && extras.count > 0) || extras.total !== null;

  const why = impliedYes
    ? "After the clarifying email the guest only states who is coming, which counts as coming."
    : extras.ambiguous
      ? "The guest is coming but the number of people they are bringing is not clear."
      : extras.count && extras.count > 0
        ? `The guest is coming and bringing ${extras.count} more.`
        : "The guest says they are coming, with no one else mentioned.";
  const confidence = impliedYes ? 0.7 : weakOnly ? 0.8 : extras.ambiguous ? 0.8 : 0.88;
  return done(build("COMING", extras.count, extras.ambiguous, dietary, confidence, why), "coming", evidence);
}

/** Pure, deterministic reader (no network). Conservative: anything doubtful is UNCLEAR. */
export function readWithRules(input: ReadInput): Reading {
  return analyseWithRules(input).reading;
}

export { normaliseDietaryLabel };
