// Display-safety filter for the dashboard's suggestion lists (Quick pick + 1-click examples).
// Long-tail tickers are user-generated; anything profane, sexual, hateful or built on a religious
// figure is kept out of the suggestions. This only affects what ExitGuard *suggests* — any mint can
// still be audited by pasting its address.

// Matched anywhere inside the normalised text.
const SUBSTRINGS = [
  // profanity
  'fuck', 'fuk', 'fck', 'shit', 'bitch', 'cunt', 'bastard', 'asshole', 'wank', 'piss', 'dildo', 'retard',
  // sexual
  'porn', 'p0rn', 'hentai', 'nsfw', 'nude', 'penis', 'pnis', 'vagina', 'pussy', 'boob', 'titties', 'tits', 'milf',
  'whore', 'slut', 'horny', 'blowjob', 'handjob', 'orgasm', 'erotic', 'onlyfans', 'fetish', 'incest', 'sexy', 'xxx',
  'cock', 'dick', 'jizz', 'semen', 'testicle', 'ballsack', 'coochie', 'twerk',
  // slurs / hate / violence
  'nigg', 'nigra', 'faggot', 'tranny', 'chink', 'kike', 'hitler', 'nazi', 'kkk', 'holocaust', 'genocide',
  'rapist', 'pedo', 'paedo', 'molest', 'suicide', 'terrorist', 'jihad', 'lynch', 'swastika',
  // religious figures / faiths (kept out so suggestions never offend)
  'jesus', 'christ', 'allah', 'muhammad', 'mohammed', 'mohammad', 'prophet', 'buddha', 'yahweh', 'jehovah', 'messiah',
  'satan', 'lucifer', 'antichrist', 'bible', 'quran', 'koran', 'torah', 'islam', 'muslim', 'hindu', 'krishna', 'shiva',
  'vishnu', 'hanuk', 'chanuk', 'ramadan', 'vatican', 'crucif', 'blasphem', 'infidel', 'kafir',
];

// Short or ambiguous words: matched only as a whole word (so "class", "analyst", "godot" pass).
const WORDS = [
  'ass', 'cum', 'sex', 'anal', 'fag', 'gay', 'jew', 'jews', 'god', 'gods', 'lord', 'pope', 'holy', 'hell', 'damn',
  'kill', 'die', 'nut', 'hoe', 'thot', 'tit', 'pee', 'poo', 'poop', 'crap', 'meth', 'coke', 'heroin', 'crack', 'weed',
  'devil', 'demon', 'rape', 'isis', 'spic', 'arse', 'church', 'mosque', 'pray', 'sin', 'cult', 'hamas', 'nword',
];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', $: 's', '@': 'a', '!': 'i', '=': 'e', '€': 'e', '+': 't' };

const leet = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[0134578$@!=€+]/g, (c) => LEET[c] ?? ' ');

export function unsafeReason(text) {
  const raw = String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  // Two readings: digits/symbols as letters ("P=NIS", "sh1t") and symbols simply dropped ("f.u.c.k").
  const variants = [leet(raw), raw];
  for (const v of variants) {
    const squashed = v.replace(/[^a-z]/g, '');
    for (const w of SUBSTRINGS) if (squashed.includes(w)) return w;
    const words = v.split(/[^a-z]+/).filter(Boolean);
    for (const w of WORDS) if (words.includes(w)) return w;
  }
  return null;
}

// A token is shown in suggestion lists only if both its symbol and its name are clean and printable.
export function isCleanToken(t) {
  const symbol = String(t?.symbol || '').trim();
  const name = String(t?.name || '').trim();
  if (!symbol || symbol.length > 16) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(symbol)) return false; // plain tickers only (no symbols/emoji tricks)
  return !unsafeReason(symbol) && !unsafeReason(name);
}
