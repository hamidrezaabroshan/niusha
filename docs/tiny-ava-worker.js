// Adapted from Mehdi Allahyari / OncillaAI's tiny-ava-demo at 32c6b37876370eb3bab73c77fbfb81e54b2c4b48
// tiny-ava v2 Web Worker: Unified 4-Voice Bilingual (FA + EN) 100% In-Browser TTS
// Models: tiny-ava-v2.onnx (34.4 MB) + persian-g2p-tiny int8 ONNX (8.4 MB) + lexicon_en.tsv (3.3 MB)

const SAMPLE_RATE = 24000;
const PEAK = 0.99;
// The small models garble long input, so text is read in short parts.
const SEGMENT_WORDS = 14;
const G2P_WORDS = 6;
const G2P_CHARS = 48;
const SEGMENT_GAP = Math.round(SAMPLE_RATE * 0.12);

// Exact 84-symbol unified FA + EN table (matches results/v2_bilingual/tiny-ava-v2.json)
const SYMBOLS = [
  "<pad>", "<bos>", "<eos>", "<sp>", "<unk>",
  ",", ".", "?", "!", ";", ":", '"', "'", "(", ")", "—", "…",
  "p", "b", "t", "d", "k", "ɡ", "f", "v", "θ", "ð", "s", "z", "ʃ", "ʒ", "h",
  "m", "n", "ŋ", "l", "ɹ", "j", "w", "tʃ", "dʒ", "ɾ", "ʔ", "q", "x", "r",
  "ə", "ɐ", "ɚ", "ᵻ", "ɪ", "i", "iː", "ɛ", "æ", "ʌ", "ɑː", "ɔ", "ɔː", "ʊ", "uː", "ɜː",
  "eɪ", "aɪ", "ɔɪ", "oʊ", "aʊ", "iə", "oː",
  "ɑːɹ", "ɔːɹ", "oːɹ", "ɪɹ", "ɛɹ", "ʊɹ", "aɪɚ", "aɪə", "əl", "n̩",
  "a", "e", "o", "u", "ɑ",
];
const BOS = "<bos>", EOS = "<eos>", SP = "<sp>", UNK = "<unk>";
const PUNCTUATION = new Set([",", ".", "?", "!", ";", ":", '"', "'", "(", ")", "—", "…"]);
const SYMBOL_TO_ID = Object.fromEntries(SYMBOLS.map((s, i) => [s, i]));
const PHONE_SET = new Set(SYMBOLS.slice(17));
const VOWELS = new Set(SYMBOLS.slice(46));

const VOICES = ["parisa", "voa_man", "mana", "en_f2"];

const REPR1_TO_IPA = {
  a: "a", A: "ɑ", e: "e", o: "o", i: "i", u: "u",
  p: "p", b: "b", t: "t", d: "d", k: "k", g: "ɡ", q: "q", "?": "ʔ",
  f: "f", v: "v", s: "s", z: "z", S: "ʃ", Z: "ʒ", ";": "ʒ", x: "x", h: "h",
  C: "tʃ", j: "dʒ", m: "m", n: "n", l: "l", r: "r", y: "j",
};

const CHAR_MAP = {
  "\u064a": "\u06cc", "\u0649": "\u06cc", "\u0643": "\u06a9", "\u0629": "\u0647",
  "\u06c0": "\u0647", "\u0623": "\u0627", "\u0625": "\u0627", "\u0671": "\u0627",
  "\u0640": "", "\u200b": "", "\u200d": "", "\ufeff": "", "\u00a0": " ",
  "،": ",", "؟": "?", "؛": ";", "«": '"', "»": '"',
  "‘": "'", "’": "'", "“": '"', "”": '"', "–": "—", "―": "—",
};

const EN_LETTERS = {
  a: "ˈeɪ", b: "b ˈiː", c: "s ˈiː", d: "d ˈiː", e: "ˈiː", f: "ˈɛ f", g: "dʒ ˈiː", h: "ˈeɪ tʃ",
  i: "ˈaɪ", j: "dʒ ˈeɪ", k: "k ˈeɪ", l: "ˈɛ l", m: "ˈɛ m", n: "ˈɛ n", o: "ˈoʊ", p: "p ˈiː",
  q: "k j ˈuː", r: "ˈɑːɹ", s: "ˈɛ s", t: "t ˈiː", u: "j ˈuː", v: "v ˈiː", w: "d ˈʌ b əl j uː",
  x: "ˈɛ k s", y: "w ˈaɪ", z: "z ˈiː",
};

const EN_NUMBERS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_SCALES = ["", "thousand", "million", "billion", "trillion"];

function englishDigits(digits) {
  return [...digits].map(digit => EN_NUMBERS[Number(digit)]).join(" ");
}

function englishInteger(digits) {
  if (digits.length > 15 || (digits.length > 1 && digits.startsWith("0"))) return englishDigits(digits);
  if (digits === "0") return "zero";
  const words = [];
  for (let end = digits.length, scale = 0; end > 0; end -= 3, scale++) {
    const group = Number(digits.slice(Math.max(0, end - 3), end));
    if (!group) continue;
    const remainder = group % 100;
    const hundreds = group >= 100 ? EN_NUMBERS[Math.floor(group / 100)] + " hundred" : "";
    const tens = remainder < 20 ? EN_NUMBERS[remainder] :
      [EN_TENS[Math.floor(remainder / 10)], remainder % 10 ? EN_NUMBERS[remainder % 10] : ""].filter(Boolean).join(" ");
    words.unshift([hundreds, remainder ? tens : "", EN_SCALES[scale]].filter(Boolean).join(" "));
  }
  return words.join(" ");
}

function englishNumberText(text) {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[\u066b\u066c]/g, mark => mark === "\u066b" ? "." : ",")
    .replace(/[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+|:\d{2})?/g, value => {
      const sign = /^[+−-]/.test(value) ? (value[0] === "+" ? "plus " : "minus ") : "";
      const [whole, fraction] = value.slice(sign ? 1 : 0).replace(/,/g, "").split(/[.:]/);
      let suffix = "";
      if (value.includes(":")) {
        suffix = fraction === "00" ? " o'clock" : " " + (fraction.startsWith("0") ? "oh " + EN_NUMBERS[Number(fraction)] : englishInteger(fraction));
      } else if (fraction) {
        suffix = " point " + englishDigits(fraction);
      }
      return " " + sign + englishInteger(whole) + suffix + " ";
    });
}

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder("utf-8", { fatal: false });

let g2pEncSess = null, g2pDecSess = null, ttsSess = null, enLex = null;

async function loadAll() {
  if (ttsSess) return;
  const { ortAssets, readOfflineAssets, tinyAvaAssets } = await import('./offline-models.js');
  const [script, module, binary] = await readOfflineAssets(ortAssets);
  const [scriptUrl, moduleUrl, wasmUrl] = (await Promise.all([script.blob(), module.blob(), binary.blob()]))
    .map(blob => URL.createObjectURL(blob));
  try {
    importScripts(scriptUrl);
    // The ONNX loader cannot resolve a relative WASM URL from a blob module.
    ort.env.wasm.wasmPaths = { mjs: moduleUrl, wasm: wasmUrl };
    ort.env.wasm.numThreads = 1;

    const assets = await readOfflineAssets(tinyAvaAssets);
    const [encoder, decoder, lexicon, model] = assets;
    enLex = new Map();
    for (const line of (await lexicon.text()).split("\n")) {
      const tab = line.indexOf("\t");
      if (tab > 0) enLex.set(line.slice(0, tab), line.slice(tab + 1).trim());
    }
    g2pEncSess = await ort.InferenceSession.create(await encoder.arrayBuffer(), { executionProviders: ["wasm"] });
    g2pDecSess = await ort.InferenceSession.create(await decoder.arrayBuffer(), { executionProviders: ["wasm"] });
    ttsSess = await ort.InferenceSession.create(await model.arrayBuffer(), { executionProviders: ["wasm"] });
  } finally {
    URL.revokeObjectURL(scriptUrl);
    URL.revokeObjectURL(moduleUrl);
    URL.revokeObjectURL(wasmUrl);
  }
}

function normalizeText(text) {
  let s = text.normalize("NFC");
  let out = "";
  for (const ch of s) out += (ch in CHAR_MAP) ? CHAR_MAP[ch] : ch;
  out = out.replace(/[\u064b-\u064d\u0652-\u065f\u0670]/g, "");
  out = out.replace(/\.{3,}/g, "…").replace(/-{2,}|\s-\s/g, "—");
  out = out.replace(/\u200c+/g, "\u200c").replace(/\s+\u200c|\u200c\s+/g, " ");
  return out.replace(/\s+/g, " ").trim();
}

function ensureMark(text) {
  const s = text.trim();
  if (!s) return s;
  return ".!؟?…،,;؛:".includes(s.slice(-1)) ? s : s + ".";
}

function splitPunctChunks(text) {
  const pieces = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (!PUNCTUATION.has(ch)) continue;
    const prev = i > 0 ? text[i - 1] : "";
    const nxt = i + 1 < text.length ? text[i + 1] : "";
    if (ch === "'" && /[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(nxt)) continue;
    if (".,:".includes(ch) && /\p{Nd}/u.test(prev) && /\p{Nd}/u.test(nxt)) continue;
    const seg = text.slice(start, i).trim();
    if (seg) pieces.push([false, seg]);
    pieces.push([true, ch]);
    start = i + 1;
  }
  const tail = text.slice(start).trim();
  if (tail) pieces.push([false, tail]);
  return pieces;
}

// Split text into groups of whole words within the word and character limits.
function groupWords(text, maxWords, maxChars = Infinity) {
  const groups = [];
  let group = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (group.length && (group.length >= maxWords || [...group, word].join(" ").length > maxChars)) {
      groups.push(group.join(" "));
      group = [];
    }
    group.push(word);
  }
  if (group.length) groups.push(group.join(" "));
  return groups;
}

// Split a reply into short utterances at clause punctuation or the word limit.
function splitSegments(text) {
  const segments = [];
  let current = "";
  const close = () => {
    if (/[\p{L}\p{N}]/u.test(current)) segments.push(current.trim());
    current = "";
  };
  for (const [isPunct, val] of splitPunctChunks(normalizeText(text))) {
    if (isPunct) {
      current += val;
      if (".!?…;:,".includes(val)) close();
      continue;
    }
    groupWords(val, SEGMENT_WORDS).forEach((group, index) => {
      // A part cut at the word limit ends with a comma so its intonation continues.
      if (index) {
        current += ",";
        close();
      }
      current += (current ? " " : "") + group;
    });
  }
  close();
  return segments;
}

function splitLangSpans(piece, defaultLanguage) {
  const hasFa = /(?=[\u0600-\u06FF])\p{L}/u.test(piece);
  const hasEn = /[A-Za-z]/.test(piece);
  if (hasFa && !hasEn) return [["fa", piece]];
  if (hasEn && !hasFa) return [["en", piece]];
  if (!hasFa && !hasEn) return [[defaultLanguage, piece]];
  const spans = [];
  let cur = null, buf = [];
  for (const tok of piece.split(/\s+/)) {
    const lang = /(?=[\u0600-\u06FF])\p{L}/u.test(tok) ? "fa" : (/[A-Za-z]/.test(tok) ? "en" : (cur || defaultLanguage));
    if (cur && lang !== cur) { spans.push([cur, buf.join(" ")]); buf = []; }
    cur = lang; buf.push(tok);
  }
  if (buf.length && cur) spans.push([cur, buf.join(" ")]);
  return spans;
}

function byt5Encode(text) {
  const bytes = utf8Enc.encode(text);
  const out = new BigInt64Array(bytes.length + 1);
  for (let i = 0; i < bytes.length; i++) out[i] = BigInt(bytes[i] + 3);
  out[bytes.length] = 1n;
  return out;
}

function byt5Decode(ids) {
  const bytes = [];
  for (const id of ids) if (id >= 3 && id <= 258) bytes.push(id - 3);
  return utf8Dec.decode(new Uint8Array(bytes)).trim();
}

async function runFaG2P(clause, maxLen = 256) {
  const inIds = byt5Encode(clause);
  const srcLen = inIds.length;
  const attn = new BigInt64Array(srcLen).fill(1n);
  const encOut = await g2pEncSess.run({
    input_ids: new ort.Tensor("int64", inIds, [1, srcLen]),
    attention_mask: new ort.Tensor("int64", attn, [1, srcLen]),
  });
  const encHidden = encOut.encoder_hidden_states;
  const attnTensor = new ort.Tensor("int64", attn, [1, srcLen]);
  const decIds = [0];
  for (let step = 0; step < maxLen; step++) {
    const dTensor = new ort.Tensor("int64", BigInt64Array.from(decIds.map(BigInt)), [1, decIds.length]);
    const decOut = await g2pDecSess.run({
      decoder_input_ids: dTensor, encoder_hidden_states: encHidden, encoder_attention_mask: attnTensor,
    });
    const logits = decOut.logits.data;
    const vocab = decOut.logits.dims[2];
    const off = (decIds.length - 1) * vocab;
    let bestId = 0, bestVal = -Infinity;
    for (let v = 0; v < vocab; v++) {
      if (logits[off + v] > bestVal) { bestVal = logits[off + v]; bestId = v; }
    }
    if (bestId === 1) break;
    decIds.push(bestId);
  }
  return byt5Decode(decIds.slice(1));
}

function repr1ToWords(repr1) {
  const words = [];
  for (const rawW of repr1.trim().split(/\s+/)) {
    if (!rawW) continue;
    const m = rawW.match(/^(.*?)-(ye|e)$/);
    let stem = m && m[1] ? m[1].replace(/-/g, "") : rawW.replace(/-/g, "");
    const ez = m && m[1] ? m[2] : "";
    if (stem.length >= 2 && stem[0] === "?" && "aAeoiu".includes(stem[1])) stem = stem.slice(1);
    const phones = [];
    for (let i = 0; i < stem.length; i++) {
      if (i + 1 < stem.length && stem[i] === "z" && stem[i + 1] === "h") { phones.push(["ʒ", 0]); i++; continue; }
      const ipa = REPR1_TO_IPA[stem[i]];
      if (ipa) phones.push([ipa, 0]);
    }
    for (let i = phones.length - 1; i >= 0; i--) {
      if (VOWELS.has(phones[i][0])) { phones[i][1] = 1; break; }
    }
    if (ez) {
      for (const ch of ez) {
        const ipa = REPR1_TO_IPA[ch];
        if (ipa) phones.push([ipa, VOWELS.has(ipa) ? 2 : 0]);
      }
    }
    if (phones.length) words.push(phones);
  }
  return words;
}

function enRuleFallback(word) {
  const out = [];
  for (let i = 0; i < word.length;) {
    const r = word.slice(i);
    if (r.startsWith("tion")) { out.push("ʃ", "ə", "n"); i += 4; }
    else if (r.startsWith("ch")) { out.push("tʃ"); i += 2; }
    else if (r.startsWith("sh")) { out.push("ʃ"); i += 2; }
    else if (r.startsWith("th")) { out.push("θ"); i += 2; }
    else if (r.startsWith("ph")) { out.push("f"); i += 2; }
    else if (r.startsWith("ng")) { out.push("ŋ"); i += 2; }
    else if (r.startsWith("ee") || r.startsWith("ea")) { out.push("iː"); i += 2; }
    else if (r.startsWith("oo")) { out.push("uː"); i += 2; }
    else if (r.startsWith("ou") || r.startsWith("ow")) { out.push("aʊ"); i += 2; }
    else if (r.startsWith("ai") || r.startsWith("ay")) { out.push("eɪ"); i += 2; }
    else if (r.startsWith("ck")) { out.push("k"); i += 2; }
    else {
      const m = { a:"æ",b:"b",c:"k",d:"d",e:"ɛ",f:"f",g:"ɡ",h:"h",i:"ɪ",j:"dʒ",k:"k",l:"l",m:"m",n:"n",o:"ɑː",p:"p",q:"k",r:"ɹ",s:"s",t:"t",u:"ʌ",v:"v",w:"w",x:"k s",y:"j",z:"z" }[word[i]];
      if (m) out.push(...m.split(" "));
      i++;
    }
  }
  return out.join(" ");
}

function englishToWords(span) {
  const spaced = englishNumberText(span).replace(/([a-z])([A-Z])/g, "$1 $2");
  const words = [];
  for (const m of spaced.matchAll(/[A-Za-z]+(?:'[A-Za-z]+)?/g)) {
    const w = m[0], low = w.toLowerCase();
    let ipaStr = enLex.get(low);
    if (!ipaStr) {
      if ((w.length >= 2 && w.length <= 4 && w === w.toUpperCase() && !/[AEIOU]/.test(w)) || ["AI","UI","UX","ID","OS","TV","PC","OK","FT"].includes(w)) {
        ipaStr = [...low].map(c => EN_LETTERS[c] || "").filter(Boolean).join(" ");
      } else if (low.endsWith("s") && enLex.has(low.slice(0, -1))) {
        ipaStr = enLex.get(low.slice(0, -1)) + " z";
      } else if (low.endsWith("ing") && (enLex.has(low.slice(0, -3)) || enLex.has(low.slice(0, -3) + "e"))) {
        ipaStr = (enLex.get(low.slice(0, -3)) || enLex.get(low.slice(0, -3) + "e")) + " ɪ ŋ";
      } else if (low.endsWith("ed") && (enLex.has(low.slice(0, -2)) || enLex.has(low.slice(0, -2) + "e"))) {
        ipaStr = (enLex.get(low.slice(0, -2)) || enLex.get(low.slice(0, -2) + "e")) + " d";
      } else {
        ipaStr = enRuleFallback(low);
      }
    }
    const units = [];
    for (let u of ipaStr.split(/\s+/)) {
      if (!u) continue;
      let lvl = 0;
      if (u.startsWith("ˈ")) { lvl = 1; u = u.slice(1); }
      else if (u.startsWith("ˌ")) { lvl = 2; u = u.slice(1); }
      if (PHONE_SET.has(u)) units.push([u, lvl]);
    }
    if (units.length) words.push(units);
  }
  return words;
}

async function phonemizeSentence(sentence, defaultLanguage) {
  const norm = normalizeText(ensureMark(sentence));
  const pChunks = splitPunctChunks(norm);
  const syms = [BOS], stress = [0];
  for (const [isPunct, val] of pChunks) {
    if (isPunct) {
      if (syms[syms.length - 1] !== val && val in SYMBOL_TO_ID) { syms.push(val); stress.push(0); }
      continue;
    }
    for (const [lang, span] of splitLangSpans(val, defaultLanguage)) {
      const words = [];
      if (lang === "fa") {
        for (const group of groupWords(span, G2P_WORDS, G2P_CHARS)) words.push(...repr1ToWords(await runFaG2P(group)));
      } else {
        words.push(...englishToWords(span));
      }
      for (const w of words) {
        const prev = syms[syms.length - 1];
        if (PHONE_SET.has(prev) || prev === UNK) { syms.push(SP); stress.push(0); }
        for (const [ph, lvl] of w) {
          syms.push(PHONE_SET.has(ph) ? ph : UNK);
          stress.push(PHONE_SET.has(ph) ? lvl : 0);
        }
      }
    }
  }
  syms.push(EOS); stress.push(0);
  if (!syms.some(s => PHONE_SET.has(s))) return null;
  return { syms, ids: syms.map(s => SYMBOL_TO_ID[s]), stress };
}

function limitPeak(wave) {
  let m = 0;
  for (let i = 0; i < wave.length; i++) { const a = Math.abs(wave[i]); if (a > m) m = a; }
  if (m <= PEAK || m === 0) return wave;
  const sc = PEAK / m, out = new Float32Array(wave.length);
  for (let i = 0; i < wave.length; i++) out[i] = wave[i] * sc;
  return out;
}

async function synthesizeSegment(text, voice) {
  const ph = await phonemizeSentence(text, voice === "en_f2" ? "en" : "fa");
  if (!ph) return null;
  const n = ph.ids.length;
  const out = await ttsSess.run({
    tokens: new ort.Tensor("int64", BigInt64Array.from(ph.ids.map(BigInt)), [1, n]),
    stress: new ort.Tensor("int64", BigInt64Array.from(ph.stress.map(BigInt)), [1, n]),
    voice: new ort.Tensor("int64", BigInt64Array.from([BigInt(VOICES.indexOf(voice))]), [1]),
    speed: new ort.Tensor("float32", Float32Array.of(1), [1]),
    pitch_shift: new ort.Tensor("float32", Float32Array.of(0), [1]),
    pitch_range: new ort.Tensor("float32", Float32Array.of(1.05), [1]),
  });
  return out.audio.data;
}

function joinAudio(parts) {
  const length = parts.reduce((total, part) => total + part.length, 0) + SEGMENT_GAP * (parts.length - 1);
  const audio = new Float32Array(length);
  let offset = 0;
  for (const part of parts) {
    audio.set(part, offset);
    offset += part.length + SEGMENT_GAP;
  }
  return audio;
}

async function synthesize({ id, text, voice }) {
  try {
    await loadAll();
    const parts = [];
    for (const segment of splitSegments(text)) {
      // The page stopped waiting: skip the remaining parts.
      if (cancelled.delete(id)) return;
      const part = await synthesizeSegment(segment, voice);
      if (part) parts.push(part);
    }
    if (!parts.length) throw new Error("Nothing pronounceable found in text.");
    const audio = new Float32Array(limitPeak(joinAudio(parts)));
    postMessage({ type: "done", id, audio, sampleRate: SAMPLE_RATE }, [audio.buffer]);
  } catch (error) {
    postMessage({ type: "error", id, code: error.message === "offline_missing" ? "offline_missing" : "ava_unavailable" });
  } finally {
    cancelled.delete(id);
  }
}

// Requests the page stopped waiting for. A cancelled request still queued is skipped.
const cancelled = new Set();
let jobs = Promise.resolve();

self.onmessage = ({ data }) => {
  if (data.cancel) {
    cancelled.add(data.cancel);
    return;
  }
  // Run one request at a time: every request shares the same model sessions.
  jobs = jobs.then(() => cancelled.delete(data.id) ? undefined : synthesize(data));
};
