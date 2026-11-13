'use strict';
// Cards (birthdays and other occasions): Team › Cards, one card's page (signing with a note and a picture, GIF or
// sticker), Start a card, birthdays (Account and the Birthdays window), and the two Home pieces: "Cards to sign" and the
// "You have a card" notice. The server (server/cards.js) decides who sees what: a card is never sent to its recipient
// before its day, and after that only to them. Stickers, covers and the confetti ship here, drawn in theme colors.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, S, helpLink, av, ask, route } = window.CD;
const C = { list: null, card: null, pic: null, sticker: null, people: null };
const OCC = { birthday: 'Birthday', anniversary: 'Work anniversary', farewell: 'Farewell', thanks: 'Thank you', getwell: 'Get well', congrats: 'Congratulations', welcome: 'Welcome', newbaby: 'New baby', retirement: 'Retirement', holiday: 'Holidays', custom: 'Something else…' };
const COVERS = { confetti: 'Confetti', balloons: 'Balloons', cake: 'Cake', stars: 'Stars', hearts: 'Hearts', flowers: 'Flowers', sunburst: 'Sunburst', dots: 'Dots', waves: 'Waves', rainbow: 'Rainbow', snow: 'Snow', night: 'Night sky', fireworks: 'Fireworks', bubbles: 'Bubbles', leaves: 'Leaves', stripes: 'Stripes', sunset: 'Sunset', party: 'Party', winter: 'Winter', ocean: 'Ocean', kraft: 'Kraft paper', plain: 'Plain' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayTxt = (s) => nice(parse(s)) + (parse(s).getFullYear() !== todayD().getFullYear() ? ', ' + parse(s).getFullYear() : '');
const mdTxt = (md) => (md ? MON[+md.slice(0, 2) - 1] + ' ' + +md.slice(3) : '');
const first = (n) => String(n || '').split(' ')[0];
const OCC_WORD = { thanks: 'thank-you', getwell: 'get-well', holiday: 'holiday', congrats: 'congratulations', newbaby: 'new baby' };
const celebWhat = (p) => (p.kind === 'anniversary' ? p.years + '-year work anniversary' : 'birthday');
const occOf = (o, label) => (o === 'custom' ? String(label || 'special').toLowerCase() : OCC_WORD[o] || (OCC[o] || 'Card').toLowerCase());

// ---------- stickers and cover art (inline SVG, colors from the theme) ----------
const STK = {
  cake: '<rect x="8" y="51" width="48" height="5" rx="2.5" class="skd"/><rect x="12" y="30" width="40" height="22" rx="4" class="sk2"/><path d="M12 37q5 6 10 0t10 0 10 0 10 0v-3a4 4 0 0 0-4-4H16a4 4 0 0 0-4 4z" class="skw"/><rect x="30" y="17" width="4" height="13" rx="1.5" class="sk1"/><path d="M32 6c4 5 4 7 2.5 9.5a3 3 0 0 1-5 0C28 13 28 11 32 6z" class="sk3"/>',
  balloons: '<path d="M21 36c3 8 8 12 11 22M43 34c-2 9-7 14-11 24M32 38v20" class="skl"/><ellipse cx="21" cy="22" rx="10" ry="12.5" class="sk2"/><ellipse cx="43" cy="20" rx="10" ry="12.5" class="sk1"/><ellipse cx="32" cy="27" rx="9" ry="11.5" class="sk3"/><ellipse cx="18" cy="17" rx="2.5" ry="4" class="skh"/><ellipse cx="40" cy="15" rx="2.5" ry="4" class="skh"/>',
  gift: '<rect x="10" y="26" width="44" height="30" rx="3" class="sk1"/><rect x="7" y="19" width="50" height="10" rx="3" class="sk1 skdk"/><rect x="29" y="19" width="6" height="37" class="sk3"/><path d="M32 19c-6-10-16-10-15-4 1 5 9 5 15 4zM32 19c6-10 16-10 15-4-1 5-9 5-15 4z" class="sk3"/>',
  partyhat: '<path d="M32 8 50 54H14z" class="sk1"/><path d="M22.5 33l8 3-10 4zM36 18l5 13-9-3zM41 44l6 8-11-3z" class="sk3"/><rect x="11" y="52" width="42" height="5" rx="2.5" class="sk2"/><circle cx="32" cy="8" r="5" class="sk2"/>',
  star: '<path d="M32 5l8.2 17.6 19.3 2.3-14.2 13.2 3.7 19.1L32 47.6 15 57.2l3.7-19.1L4.5 24.9l19.3-2.3z" class="sk3"/><path d="M32 18l3.6 7.7 8.4 1-6.2 5.8 1.6 8.3L32 36.6l-7.4 4.2 1.6-8.3-6.2-5.8 8.4-1z" class="skh"/>',
  heart: '<path d="M32 56S6 40 6 22.5C6 14 12.5 8 20 8c5.4 0 9.6 3 12 7.5C34.4 11 38.6 8 44 8c7.5 0 14 6 14 14.5C58 40 32 56 32 56z" class="sk2"/><ellipse cx="18" cy="20" rx="4" ry="6" class="skh" transform="rotate(-25 18 20)"/>',
  trophy: '<path d="M18 8h28v12a14 14 0 0 1-28 0z" class="sk3"/><path d="M18 12H9a8 8 0 0 0 10 12M46 12h9a8 8 0 0 1-10 12" class="skl sk3s"/><rect x="29" y="33" width="6" height="11" class="sk3"/><rect x="19" y="44" width="26" height="6" rx="2" class="skd"/><rect x="15" y="50" width="34" height="6" rx="2" class="skd"/>',
  flowers: '<path d="M20 34v22M44 32v24M32 40v16M20 46q-7-2-9-8 6 0 9 8M44 44q7-3 9-9-6 0-9 9" class="skl sk0s"/><g class="sk2"><circle cx="20" cy="20" r="6"/><circle cx="28" cy="27" r="6"/><circle cx="20" cy="34" r="6"/><circle cx="12" cy="27" r="6"/></g><circle cx="20" cy="27" r="4.5" class="sk3"/><g class="sk1"><circle cx="44" cy="16" r="6"/><circle cx="52" cy="23" r="6"/><circle cx="44" cy="30" r="6"/><circle cx="36" cy="23" r="6"/></g><circle cx="44" cy="23" r="4.5" class="sk3"/><circle cx="32" cy="38" r="5" class="sk3"/>',
  thumbs: '<rect x="6" y="28" width="11" height="26" rx="3" class="sk1 skdk"/><path d="M19 30l9-18c2-4 9-2 8 4l-2 10h15c4 0 7 4 6 8l-4 16c-1 3-3 5-6 5H19z" class="sk1"/>',
  sun: '<path d="M32 4v8M32 52v8M4 32h8M52 32h8M12 12l6 6M46 46l6 6M12 52l6-6M46 18l6-6" class="skl sk3s"/><circle cx="32" cy="32" r="14" class="sk3"/><path d="M26 30h.01M38 30h.01" class="skl skds" stroke-width="4"/><path d="M26 37q6 5 12 0" class="skl skds"/>',
  cupcake: '<path d="M16 34h32l-4 22H20z" class="sk1"/><path d="M23 35l2 20M32 35v20M41 35l-2 20" class="skl skt skws"/><path d="M13 35c0-8 6-11 10-11 1-6 5-9 9-9s8 3 9 9c4 0 10 3 10 11z" class="skp"/><path d="M22 27q5 3 10 0t10 0" class="skl skt skws"/><circle cx="32" cy="12" r="4.5" class="sk2"/>',
  rocket: '<path d="M20 38l-9 12 11-3zM44 38l9 12-11-3z" class="sk2"/><path d="M32 4c10 8 14 20 12 36H20C18 24 22 12 32 4z" class="skg"/><circle cx="32" cy="22" r="6" class="sk1"/><circle cx="32" cy="22" r="2.5" class="skh"/><path d="M24 40h16l-3 6H27z" class="sk2"/><path d="M27 46h10c0 6-3 10-5 14-2-4-5-8-5-14z" class="sk3"/>',
  coffee: '<path d="M22 6c-3 4 3 6 0 10M30 4c-3 4 3 6 0 10M38 6c-3 4 3 6 0 10" class="skl"/><path d="M44 27h4a7.5 7.5 0 0 1 0 15h-4" class="skl sk1s"/><path d="M12 22h32v22a10 10 0 0 1-10 10H22a10 10 0 0 1-10-10z" class="sk1"/><path d="M18 30q10 4 20 0" class="skl skt skws"/><rect x="8" y="54" width="44" height="4" rx="2" class="skd"/>',
  pizza: '<path d="M8 14q24-10 48 0L32 60z" class="sk3"/><path d="M8 14q24-10 48 0l-2.5 6q-21.5-9-43 0z" class="skc"/><circle cx="25" cy="27" r="4.5" class="sk2"/><circle cx="39" cy="29" r="4.5" class="sk2"/><circle cx="31" cy="42" r="4" class="sk2"/><path d="M34 20l2 3M20 34l3 1" class="skl skt sk0s"/>',
  music: '<path d="M24 47V15l28-7v32" class="skl skds"/><path d="M24 15l28-7v8l-28 7z" class="skd"/><ellipse cx="18" cy="48" rx="7.5" ry="5.5" class="sk1" transform="rotate(-18 18 48)"/><ellipse cx="46" cy="41" rx="7.5" ry="5.5" class="sk1" transform="rotate(-18 46 41)"/>',
  crown: '<path d="M8 22l12 12 12-18 12 18 12-12-4 28H12z" class="sk3"/><rect x="11" y="49" width="42" height="7" rx="2" class="sk3 skdk"/><circle cx="32" cy="38" r="4.5" class="sk2"/><circle cx="20" cy="41" r="3" class="sk1"/><circle cx="44" cy="41" r="3" class="sk1"/><circle cx="8" cy="20" r="3.5" class="sk3"/><circle cx="32" cy="14" r="3.5" class="sk3"/><circle cx="56" cy="20" r="3.5" class="sk3"/>',
  rainbow: '<path d="M6 48a26 26 0 0 1 52 0" class="skl skr sk2s"/><path d="M12.5 48a19.5 19.5 0 0 1 39 0" class="skl skr sk3s"/><path d="M19 48a13 13 0 0 1 26 0" class="skl skr sk0s"/><path d="M25.5 48a6.5 6.5 0 0 1 13 0" class="skl skr sk1s"/><g class="skg"><circle cx="9" cy="50" r="6"/><circle cx="17" cy="52" r="5"/><circle cx="55" cy="50" r="6"/><circle cx="47" cy="52" r="5"/></g>',
  medal: '<path d="M17 4h10l9 22H26z" class="sk1"/><path d="M47 4H37l-9 22h10z" class="sk2"/><circle cx="32" cy="41" r="17" class="sk3"/><circle cx="32" cy="41" r="12" class="sk3 skdk"/><path d="M32 32.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" class="skh"/>',
  smiley: '<circle cx="32" cy="32" r="26" class="sk3"/><ellipse cx="23" cy="26" rx="3.5" ry="4.5" class="skd"/><ellipse cx="41" cy="26" rx="3.5" ry="4.5" class="skd"/><path d="M19 36q13 15 26 0" class="skl skds"/><ellipse cx="17" cy="16" rx="4" ry="6" class="skh" transform="rotate(30 17 16)"/>',
  sparkles: '<path d="M26 6l4.5 15.5L46 26l-15.5 4.5L26 46l-4.5-15.5L6 26l15.5-4.5z" class="sk3"/><path d="M48 34l2.6 8.4L59 45l-8.4 2.6L48 56l-2.6-8.4L37 45l8.4-2.6z" class="sk1"/><path d="M14 44l1.8 5.2L21 51l-5.2 1.8L14 58l-1.8-5.2L7 51l5.2-1.8z" class="sk2"/>',
  donut: '<circle cx="32" cy="32" r="25" class="skc"/><path d="M32 11a21 21 0 1 1 0 42 21 21 0 0 1 0-42z" class="skp"/><circle cx="32" cy="32" r="8.5" class="skc"/><circle cx="32" cy="32" r="6" class="skw"/><path d="M20 21l3 2M42 18l-2 3" class="skl skt sk1s"/><path d="M47 35l-3 1M22 43l2-3" class="skl skt sk3s"/><path d="M34 48l1-3M15 31h3" class="skl skt sk0s"/>',
  popper: '<path d="M10 56l10-30 18 18z" class="sk1"/><path d="M15 45l5 5M18 36l10 10" class="skl skt skws"/><path d="M30 17l3-8M41 24l8-4M45 34l9 1" class="skl skt sk3s"/><circle cx="47" cy="11" r="3" class="sk2"/><circle cx="55" cy="23" r="2.5" class="sk0"/><rect x="23" y="7" width="6" height="3" rx="1" class="sk2" transform="rotate(30 26 8)"/><circle cx="52" cy="45" r="2.5" class="sk1"/><rect x="36" y="4" width="5" height="3" rx="1" class="sk0" transform="rotate(-20 38 5)"/>',
  icecream: '<path d="M20 30h24L32 60z" class="skc"/><path d="M24 35l13 13M40 35L28 47" class="skl skt skws"/><circle cx="25" cy="27" r="9" class="skp"/><circle cx="39" cy="27" r="9" class="sk3"/><circle cx="32" cy="17" r="9" class="skp"/><circle cx="32" cy="6" r="3" class="sk2"/>',
  cookie: '<circle cx="32" cy="32" r="24" class="sk3 skdk"/><g class="skch"><circle cx="24" cy="24" r="3"/><circle cx="38" cy="20" r="2.5"/><circle cx="41" cy="36" r="3"/><circle cx="26" cy="41" r="2.5"/><circle cx="32" cy="30" r="2"/><circle cx="18" cy="33" r="1.8"/></g>',
  gradcap: '<path d="M16 30v12c0 4 8 8 16 8s16-4 16-8V30l-16 7z" class="skd skdk"/><path d="M32 12 60 24 32 36 4 24z" class="skd"/><path d="M52 27v14" class="skl skt sk3s"/><circle cx="52" cy="43" r="3.5" class="sk3"/>',
  house: '<path d="M16 28 32 14l16 14v26H16z" class="skg sko"/><path d="M10 30 32 10l22 20-3 3L32 16 13 33z" class="sk2"/><rect x="27" y="38" width="10" height="16" rx="1.5" class="skc"/><rect x="38" y="30" width="7" height="7" rx="1" class="sk1"/><rect x="19" y="30" width="7" height="7" rx="1" class="sk1"/><rect x="40" y="12" width="5" height="10" class="skc"/>',
  plane: '<path d="M58 8 6 30l18 6 4 18 9-12 12 8z" class="sk1"/><path d="M24 36 58 8 31 41z" class="sk1 skdk"/><path d="M4 50q8-6 16-2M2 58q10-6 20-2" class="skl skt"/>',
  bottle: '<rect x="22" y="22" width="20" height="35" rx="6" class="skg sko"/><path d="M22 34h8M22 42h8M22 50h8" class="skl skt"/><rect x="20" y="16" width="24" height="7" rx="2" class="sk1"/><path d="M27 16c0-6 2-10 5-10s5 4 5 10z" class="skp"/>',
  bandage: '<g transform="rotate(-40 32 32)"><rect x="4" y="22" width="56" height="20" rx="10" class="skp"/><rect x="22" y="22" width="20" height="20" class="skg"/><g class="skd"><circle cx="27" cy="27" r="1.4"/><circle cx="37" cy="27" r="1.4"/><circle cx="27" cy="37" r="1.4"/><circle cx="37" cy="37" r="1.4"/><circle cx="32" cy="32" r="1.4"/></g></g>',
  snowman: '<circle cx="32" cy="45" r="15" class="skg sko"/><circle cx="32" cy="23" r="10" class="skg sko"/><rect x="21" y="11" width="22" height="3.5" rx="1" class="skd"/><rect x="25" y="2" width="14" height="10" rx="1.5" class="skd"/><circle cx="28" cy="21" r="1.6" class="skd"/><circle cx="36" cy="21" r="1.6" class="skd"/><path d="M32 24l7 2-7 1.5z" class="skc"/><path d="M23 31q9 5 18 0" class="skl sk2s"/><circle cx="32" cy="41" r="1.8" class="skd"/><circle cx="32" cy="48" r="1.8" class="skd"/>',
  tree: '<path d="M32 6 48 26h-8l11 15H38l13 14H13l13-14H13l11-15h-8z" class="sk0"/><rect x="28" y="55" width="8" height="7" class="skc"/><circle cx="27" cy="33" r="2.6" class="sk2"/><circle cx="38" cy="24" r="2.6" class="sk3"/><circle cx="37" cy="46" r="2.6" class="sk1"/><circle cx="24" cy="48" r="2.6" class="sk3"/><path d="M32 0l2.2 4.4 4.8.6-3.5 3.3.9 4.7L32 10.8 27.6 13l.9-4.7L25 5l4.8-.6z" class="sk3"/>',
  moon: '<path d="M42 6a26 26 0 1 0 16 38A22 22 0 0 1 42 6z" class="sk3"/><circle cx="34" cy="38" r="3" class="sk3 skdk"/><circle cx="24" cy="26" r="2" class="sk3 skdk"/><path d="M12 10l1 3 3 1-3 1-1 3-1-3-3-1 3-1zM54 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" class="sk3"/>',
  lightbulb: '<path d="M32 6a18 18 0 0 0-10 33c2 2 3 4 3 7h14c0-3 1-5 3-7A18 18 0 0 0 32 6z" class="sk3"/><rect x="25" y="47" width="14" height="5" rx="1.5" class="skg sko"/><rect x="26.5" y="53" width="11" height="5" rx="2" class="skg sko"/><path d="M28 37l4-9 4 9" class="skl skt skds"/><path d="M8 22H3M56 22h5M13 8 9 4M51 8l4-4" class="skl skt sk3s"/>',
  cat: '<path d="M14 26 12 6l14 10h12l14-10-2 20c4 4 6 9 6 14 0 12-11 18-24 18S8 52 8 40c0-5 2-10 6-14z" class="skc"/><path d="M16 12l6 6M48 12l-6 6" class="skl skt skp"/><ellipse cx="24" cy="36" rx="3" ry="4" class="skd"/><ellipse cx="40" cy="36" rx="3" ry="4" class="skd"/><path d="M30 44h4l-2 3z" class="skp"/><path d="M32 47q-3 4-7 2M32 47q3 4 7 2M8 41l10 1.5M8 48l10-2M56 41l-10 1.5M56 48l-10-2" class="skl skt skds"/>',
  dog: '<ellipse cx="32" cy="36" rx="18" ry="20" class="sk3 skdk"/><path d="M15 20c-9 4-11 19-4 25 4-4 7-13 9-19zM49 20c9 4 11 19 4 25-4-4-7-13-9-19z" class="skc"/><ellipse cx="25" cy="32" rx="3" ry="3.5" class="skd"/><ellipse cx="39" cy="32" rx="3" ry="3.5" class="skd"/><ellipse cx="32" cy="42" rx="5" ry="3.5" class="skd"/><path d="M32 45v4M27 50q5 3 10 0" class="skl skt skds"/><path d="M30 51q2 6 4 0z" class="skp"/>',
  plant: '<path d="M32 37V18" class="skl sk0s"/><path d="M32 27c-12 0-16-8-16-14 10 0 16 4 16 14zM32 23c10 0 14-7 14-13-9 0-14 4-14 13z" class="sk0"/><path d="M18 41h28l-4 17H22z" class="skc"/><rect x="15" y="36" width="34" height="7" rx="2" class="skc skdk"/>',
};
const STK_NAME = { cake: 'Cake', balloons: 'Balloons', gift: 'Gift', partyhat: 'Party hat', star: 'Star', heart: 'Heart', trophy: 'Trophy', flowers: 'Flowers', thumbs: 'Thumbs up', sun: 'Sunshine',
  popper: 'Party popper', icecream: 'Ice cream', cookie: 'Cookie', gradcap: 'Graduation cap', house: 'New home', plane: 'Paper plane', bottle: 'Baby bottle', bandage: 'Bandage', snowman: 'Snowman', tree: 'Holiday tree', moon: 'Moon', lightbulb: 'Bright idea', cat: 'Cat', dog: 'Dog',
  cupcake: 'Cupcake', rocket: 'Rocket', coffee: 'Coffee', pizza: 'Pizza', music: 'Music', crown: 'Crown', rainbow: 'Rainbow', medal: 'Medal', smiley: 'Smiley', sparkles: 'Sparkles', donut: 'Donut', plant: 'Plant' };
const sticker = (k, cls) => (STK[k] ? '<svg class="stk' + (cls ? ' ' + cls : '') + '" viewBox="0 0 64 64" aria-hidden="true">' + STK[k] + '</svg>' : '');
// a cover's decoration: scattered pieces, the same every time for a given card
function coverArt(kind, seed, mode) {
  // mode: true for the wide band on a card's page, 'tall' for the front of the folded card, nothing for the small tiles
  const tall = mode === 'tall', wide = mode === true, W = tall ? 300 : wide ? 1000 : 400, H = tall ? 420 : wide ? 170 : 120, N = tall ? 60 : wide ? 90 : 34;
  let n = (seed || 7) * 9301 + 49297; const rnd = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
  const cls = ['sk1', 'sk2', 'sk3', 'sk0'];
  if (kind === 'confetti') return '<svg class="cdart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + Array.from({ length: N }, (_, i) => {
    let x = rnd() * W, y = rnd() * H; const r = rnd() * 360, c = cls[i % 4];
    if (wide && x > W * 0.26 && x < W * 0.74) x += x < W / 2 ? -W * 0.26 : W * 0.26;   // keep the middle clear for the title
    if (tall && y > H * 0.36 && y < H * 0.64) y += y < H / 2 ? -H * 0.2 : H * 0.2;
    return i % 3 ? '<rect x="' + x.toFixed(0) + '" y="' + y.toFixed(0) + '" width="7" height="3.5" rx="1" class="' + c + '" transform="rotate(' + r.toFixed(0) + ' ' + x.toFixed(0) + ' ' + y.toFixed(0) + ')"/>' : '<circle cx="' + x.toFixed(0) + '" cy="' + y.toFixed(0) + '" r="2.6" class="' + c + '"/>'; }).join('') + '</svg>';
  if (kind === 'stars') return '<svg class="cdart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + Array.from({ length: (wide || tall) ? 30 : 16 }, () => {
    let x = rnd() * W, y = rnd() * H; if (wide && x > W * 0.26 && x < W * 0.74) x += x < W / 2 ? -W * 0.26 : W * 0.26; if (tall && y > H * 0.36 && y < H * 0.64) y += y < H / 2 ? -H * 0.2 : H * 0.2; const s = 0.12 + rnd() * 0.18; return '<g transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ') scale(' + s.toFixed(2) + ')">' + STK.star.split('<path')[1].replace(/^/, '<path') + '</g>'; }).join('') + '</svg>';
  const svg = (inner) => '<svg class="cdart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + inner + '</svg>';
  const spot = () => { let x = rnd() * W, y = rnd() * H; if (wide && x > W * 0.26 && x < W * 0.74) x += x < W / 2 ? -W * 0.26 : W * 0.26;
    if (tall && y > H * 0.36 && y < H * 0.64) y += y < H / 2 ? -H * 0.2 : H * 0.2; return [x, y]; };
  const shape = (k) => STK[k].split('<path')[1].replace(/^/, '<path');
  if (kind === 'hearts') return svg(Array.from({ length: (wide || tall) ? 26 : 12 }, () => { const [x, y] = spot(), s = 0.18 + rnd() * 0.2, r = rnd() * 50 - 25;
    return '<g transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ') rotate(' + r.toFixed(0) + ') scale(' + s.toFixed(2) + ')" opacity="' + (0.45 + rnd() * 0.5).toFixed(2) + '">' + shape('heart') + '</g>'; }).join(''));
  if (kind === 'dots') return svg(Array.from({ length: Math.ceil(W / 26) * Math.ceil(H / 26) }, (_, i) => { const cols = Math.ceil(W / 26), cx = (i % cols) * 26 + (Math.floor(i / cols) % 2 ? 13 : 0), cy = Math.floor(i / cols) * 26 + 8;
    return '<circle cx="' + cx + '" cy="' + cy + '" r="4" class="' + cls[i % 4] + '" opacity=".35"/>'; }).join(''));
  if (kind === 'waves') return svg([0, 1, 2, 3, 4, 5].map((i) => { const y = 14 + i * (H / 6), a = 7 + (i % 3) * 2; let d = 'M-20 ' + y.toFixed(0);
    for (let x = -20; x < W + 40; x += 40) d += ' q10 ' + (-a) + ' 20 0 t20 0'; return '<path d="' + d + '" class="cdwave ' + ['sk1s', 'sk0s', 'sk3s', 'sk2s'][i % 4] + '"/>'; }).join(''));
  if (kind === 'sunburst') return svg(Array.from({ length: 24 }, (_, i) => { const a1 = (i / 24) * Math.PI * 2, a2 = ((i + 0.5) / 24) * Math.PI * 2, R = W, cx = W / 2, cy = H / 2;
    return i % 2 ? '' : '<path d="M' + cx + ' ' + cy + 'L' + (cx + Math.cos(a1) * R).toFixed(0) + ' ' + (cy + Math.sin(a1) * R).toFixed(0) + 'L' + (cx + Math.cos(a2) * R).toFixed(0) + ' ' + (cy + Math.sin(a2) * R).toFixed(0) + 'z" class="cdray"/>'; }).join(''));
  if (kind === 'snow') return svg(Array.from({ length: (wide || tall) ? 40 : 18 }, () => { const [x, y] = spot(), s = 3 + rnd() * 5;
    return '<path d="M' + x.toFixed(0) + ' ' + (y - s).toFixed(1) + 'v' + (2 * s).toFixed(1) + 'M' + (x - s * 0.87).toFixed(1) + ' ' + (y - s / 2).toFixed(1) + 'l' + (s * 1.73).toFixed(1) + ' ' + s.toFixed(1) + 'M' + (x - s * 0.87).toFixed(1) + ' ' + (y + s / 2).toFixed(1) + 'l' + (s * 1.73).toFixed(1) + ' ' + (-s).toFixed(1) + '" class="cdflake"/>'; }).join(''));
  if (kind === 'night') return svg(Array.from({ length: (wide || tall) ? 50 : 22 }, () => { const [x, y] = spot(); return '<circle cx="' + x.toFixed(0) + '" cy="' + y.toFixed(0) + '" r="' + (0.8 + rnd() * 1.8).toFixed(1) + '" class="cdtwinkle"/>'; }).join('')) +
    '<span class="cdside r">' + sticker('rocket') + '</span>';
  if (kind === 'fireworks') return svg(Array.from({ length: (wide || tall) ? 7 : 4 }, (_, i) => { const [x, y] = spot(), r = ((wide || tall) ? 22 : 14) + rnd() * 14, c = ['sk1s', 'sk3s', 'sk2s', 'sk0s'][i % 4];
    return '<g class="cdfw ' + c + '">' + Array.from({ length: 12 }, (_, k) => { const a = (k / 12) * Math.PI * 2; return '<path d="M' + (x + Math.cos(a) * r * 0.35).toFixed(1) + ' ' + (y + Math.sin(a) * r * 0.35).toFixed(1) + 'L' + (x + Math.cos(a) * r).toFixed(1) + ' ' + (y + Math.sin(a) * r).toFixed(1) + '"/>'; }).join('') + '</g>'; }).join(''));
  if (kind === 'bubbles' || kind === 'ocean') return svg(Array.from({ length: (wide || tall) ? 30 : 14 }, () => { const [x, y] = spot(); return '<circle cx="' + x.toFixed(0) + '" cy="' + y.toFixed(0) + '" r="' + (3 + rnd() * ((wide || tall) ? 14 : 9)).toFixed(1) + '" class="cdbub"/>'; }).join('') +
    (kind === 'ocean' ? [0, 1, 2].map((i) => { const y = H - 10 - i * 14; let d = 'M-20 ' + y; for (let x = -20; x < W + 40; x += 40) d += ' q10 -6 20 0 t20 0'; return '<path d="' + d + '" class="cdwave cdwhite"/>'; }).join('') : ''));
  if (kind === 'leaves') return svg(Array.from({ length: (wide || tall) ? 24 : 12 }, (_, i) => { const [x, y] = spot(), r = rnd() * 360, s = 0.6 + rnd() * 0.7;
    return '<path d="M0 -10C7 -6 7 6 0 10C-7 6 -7 -6 0 -10zM0 -10V10" class="cdleafp ' + ['skc', 'sk3', 'sk2'][i % 3] + '" transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ') rotate(' + r.toFixed(0) + ') scale(' + s.toFixed(2) + ')"/>'; }).join(''));
  if (kind === 'sunset') return svg('<circle cx="' + W / 2 + '" cy="' + (H + ((wide || tall) ? 30 : 20)) + '" r="' + ((wide || tall) ? 90 : 46) + '" class="cdsun"/>');
  if (kind === 'party') return coverArt('confetti', seed, mode) + '<span class="cdside l">' + sticker('popper') + '</span><span class="cdside r">' + sticker('partyhat') + '</span>';
  if (kind === 'winter') return coverArt('snow', seed, mode) + '<span class="cdside l">' + sticker('snowman') + '</span><span class="cdside r">' + sticker('tree') + '</span>';
  if (kind === 'flowers') return '<span class="cdside l">' + sticker('flowers') + '</span><span class="cdside r">' + sticker('plant') + '</span>';
  if (kind === 'rainbow') return '<span class="cdside l">' + sticker('rainbow') + '</span><span class="cdside r">' + sticker('sparkles') + '</span>';
  if (kind === 'balloons') return '<span class="cdside l">' + sticker('balloons') + '</span><span class="cdside r">' + sticker('balloons') + '</span>';
  if (kind === 'cake') return '<span class="cdside l">' + sticker('cake') + '</span><span class="cdside r">' + sticker('partyhat') + '</span>';
  return '';
}
const coverHtml = (c, tag, sub) => '<header class="cdcover cv-' + esc(c.cover) + '">' + coverArt(c.cover, c.id, true) + '<div class="cdctext"><' + tag + '>' + esc(c.title) + '</' + tag + '>' + (sub ? '<p>' + sub + '</p>' : '') + '</div></header>';

// ---------- the opening effect: one that suits the occasion (confetti, balloons, hearts, petals, snow, sparkles) ----------
const EFFECTS = { confetti: 'Confetti', balloons: 'Balloons', hearts: 'Hearts', petals: 'Petals', snow: 'Snow', sparkles: 'Sparkles', none: 'None' };
const EFFECT_FOR = { birthday: 'confetti', anniversary: 'confetti', congrats: 'confetti', welcome: 'confetti', farewell: 'balloons', retirement: 'balloons', thanks: 'hearts', newbaby: 'hearts', getwell: 'petals', holiday: 'snow', custom: 'sparkles' };
function playEffect(kind) {
  if (!kind || kind === 'none' || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  const old = document.querySelector('.cdconf'); if (old) old.remove();
  const box = document.createElement('div'); box.className = 'cdconf fx-' + kind; box.setAttribute('aria-hidden', 'true');
  const R = Math.random, pct = () => (R() * 100).toFixed(1) + '%', sec = (a, b) => (a + R() * (b - a)).toFixed(2) + 's', px = (a) => Math.round(R() * 2 * a - a) + 'px';
  const svg = (inner, vb) => '<svg viewBox="' + (vb || '0 0 64 64') + '">' + inner + '</svg>';
  const balloon = '<path d="M32 46c-2 6 3 10 0 18" fill="none" class="cfstr"/><ellipse cx="32" cy="24" rx="17" ry="21"/><path d="M28 45h8l-4-4z"/><ellipse cx="25" cy="16" rx="4" ry="7" class="cfhl"/>';
  let html = '', life = 4800;
  if (kind === 'confetti') html = Array.from({ length: 90 }, (_, i) => '<i class="cf cf' + (i % 5) + '" style="left:' + pct() + ';animation-delay:' + sec(0, 0.9) + ';animation-duration:' + sec(2.2, 4) + ';--r:' + Math.round(R() * 720 - 360) + 'deg;--x:' + px(80) + '"></i>').join('');
  else if (kind === 'balloons') { life = 7600; html = Array.from({ length: 14 }, (_, i) => '<span class="cfb cf' + (i % 5) + '" style="left:' + (2 + R() * 90).toFixed(1) + '%;animation-delay:' + sec(0, 1.6) + ';animation-duration:' + sec(4.5, 6) + ';--x:' + px(60) + ';--s:' + (0.7 + R() * 0.6).toFixed(2) + '">' + svg(balloon) + '</span>').join(''); }
  else if (kind === 'hearts') { life = 6400; html = Array.from({ length: 28 }, (_, i) => '<span class="cfh cf' + [1, 1, 0, 4][i % 4] + '" style="left:' + pct() + ';animation-delay:' + sec(0, 1.8) + ';animation-duration:' + sec(3, 4.5) + ';--x:' + px(70) + ';--s:' + (0.5 + R() * 0.8).toFixed(2) + '">' + svg(STK.heart.split('<ellipse')[0]) + '</span>').join(''); }
  else if (kind === 'petals') { life = 8200; html = Array.from({ length: 36 }, (_, i) => '<i class="cfp cp' + (i % 3) + '" style="left:' + pct() + ';animation-delay:' + sec(0, 2) + ';animation-duration:' + sec(4.5, 6.2) + ';--r:' + Math.round(R() * 540 - 270) + 'deg;--x:' + px(140) + '"></i>').join(''); }
  else if (kind === 'snow') { life = 8600; html = Array.from({ length: 80 }, () => { const s = (4 + R() * 7).toFixed(1); return '<i class="cfs" style="left:' + pct() + ';width:' + s + 'px;height:' + s + 'px;animation-delay:' + sec(0, 2.4) + ';animation-duration:' + sec(4.5, 6.4) + ';--x:' + px(60) + '"></i>'; }).join(''); }
  else if (kind === 'sparkles') { life = 4200; html = Array.from({ length: 26 }, (_, i) => '<span class="cfk cf' + [0, 2, 1, 4][i % 4] + '" style="left:' + (3 + R() * 92).toFixed(1) + '%;top:' + (5 + R() * 80).toFixed(1) + '%;animation-delay:' + sec(0, 2.2) + ';--s:' + (0.5 + R() * 0.9).toFixed(2) + '">' + svg(shapeOf('sparkles')) + '</span>').join(''); }
  box.innerHTML = html; document.body.appendChild(box); setTimeout(() => box.remove(), life);
}
const shapeOf = (k) => STK[k].split('<path')[1].replace(/^/, '<path');

// ---------- the sidebar link and badge ----------
async function load() {
  try { const d = await api('GET', '/api/cards'); C.list = d; S.nav.cardsN = d.toSign.filter((x) => !x.mine).length + d.received.filter((x) => !x.opened).length;
    return true; } catch { S.nav.cardsN = 0; return false; }   // always in the sidebar (never for admins: the server says no)
}

// ---------- Team › Cards ----------
const tile = (x, meta, side) => '<a class="cdtile" href="#/cards/' + x.id + '"><span class="cdmini cv-' + esc(x.cover) + '">' + coverArt(x.cover, x.id) + '<b>' + esc(x.title) + '</b></span><span class="cdmeta"><span>' + meta + '</span>' + (side || '') + '</span></a>';
async function viewList() {
  const d = await api('GET', '/api/cards'); C.list = d;
  S.nav.cardsN = d.toSign.filter((x) => !x.mine).length + d.received.filter((x) => !x.opened).length;
  const sec = (title, body, extra) => '<section class="cdsec"><div class="between"><h2>' + title + '</h2>' + (extra || '') + '</div>' + body + '</section>';
  const grid = (xs, f) => '<div class="cdtiles">' + xs.map(f).join('') + '</div>';
  let html = '';
  if (d.received.length) html += sec('For you', grid(d.received, (x) => tile(x, x.from + ' signed · ' + esc(dayTxt(x.deliverOn)), x.opened ? '' : '<span class="pill ok">New</span>')));
  if (d.toSign.length) html += sec('To sign', grid(d.toSign, (x) => tile(x, 'For <b>' + esc(x.recipient.name) + '</b> · opens ' + esc(dayTxt(x.deliverOn)), x.mine ? '<span class="cdsigned">' + ic('checkc') + ' Signed</span>' : '<span class="btn sm primary">Sign</span>')));
  if (d.started.length) html += sec('You started', grid(d.started, (x) => tile(x, 'For <b>' + esc(x.recipient.name) + '</b> · opens ' + esc(dayTxt(x.deliverOn)), '<span class="cdcount">' + x.signed + (x.invited ? ' of ' + x.invited : '') + ' signed</span>')));
  if (d.soon.length) html += sec('Coming up', '<div class="cdsoon">' + d.soon.map((p) => '<div class="cdsrow">' + av(p.name, 'sm', p.id) + '<span><b>' + esc(p.name) + '</b><span class="muted"> · ' + esc(celebWhat(p)) + ' · ' + esc(dayTxt(p.on)) + '</span></span>' +
    (p.card ? '<span class="cdsigned">' + ic('checkc') + ' Card started</span>' : '<button class="btn sm" data-act="cardStart" data-user="' + p.id + '" data-occ="' + p.kind + '">Start a card</button>') + '</div>').join('') + '</div>');
  if (!html) html = '<div class="card pad emptyc"><span class="emptyart">' + ic('gift') + '</span><p class="sub">' + (d.canStart ? 'Start a card for a birthday, a work anniversary, a farewell, a thank-you or to wish someone well. Everyone in the department can sign it, and it opens on the day you pick.' : 'When someone starts a card you can sign, it shows up here.') + '</p>' +
    (d.canStart ? '<button class="btn primary" data-act="cardStart">Start a card</button>' : '') + '</div>';
  shell('cards', '<header class="between cdhead"><h1>Cards' + helpLink('cards') + '</h1><div class="row">' + (d.canStart ? '<button class="btn" data-act="cardBdays">' + ic('cake') + ' Birthdays</button><button class="btn primary" data-act="cardStart">' + ic('gift') + ' Start a card</button>' : '') + '</div></header>' + html);
  paintBadges();
}

// ---------- one card: a folded card to open and flip through (or every note on one page) ----------
const occSticker = (o) => ({ birthday: 'cake', farewell: 'balloons', thanks: 'heart', getwell: 'flowers', anniversary: 'trophy', congrats: 'medal', welcome: 'sparkles', newbaby: 'heart', retirement: 'sun', holiday: 'gift' }[o] || 'sparkles');
const noteHtml = (c, s, cls) => '<figure class="' + cls + (s.mine ? ' mine' : '') + '">' + (s.pic ? '<img src="' + esc(s.pic) + '" alt="" loading="lazy">' : '') + (s.sticker ? sticker(s.sticker, 'big') : '') +
  (s.body ? '<p>' + esc(s.body) + '</p>' : '') + '<figcaption>' + av(s.user.name, 'sm', s.user.id) + '<b>' + esc(s.user.name) + '</b>' +
  (s.mine && c.canSign ? '<span class="cdgrow"></span><button class="linkbtn" data-act="cardSign">Edit</button><button class="linkbtn danger" data-act="cardUnsign">Remove</button>' : '') + '</figcaption></figure>';
// the inside pages: a first page that says who it's from, the notes a few to a page, and a last page
function bookPages(c) {
  const pages = [], cap = 3.4, w = (s) => (s.pic ? 2.1 : s.sticker ? 1.1 : 0.6) + Math.min(2, (s.body || '').length / 170);
  pages.push('<div class="cdpin cdpfirst">' + sticker(occSticker(c.occasion), 'huge') + '<h2>' + esc(c.title) + '</h2><p>' + (c.isRecipient ? 'From ' + c.signs.length + (c.signs.length === 1 ? ' person' : ' people') + ' · ' + esc(dayTxt(c.deliverOn))
    : 'For ' + esc(c.recipient.name) + ' · opens ' + esc(dayTxt(c.deliverOn))) + '</p>' + (c.signs.length ? '<p class="cdpturn">Turn the page ' + ic('chevdown') + '</p>' : '<p class="muted">Nobody has signed yet.</p>') + '</div>');
  let cur = [], used = 0;
  for (const s of c.signs) { const x = w(s); if (cur.length && used + x > cap) { pages.push(cur); cur = []; used = 0; } cur.push(s); used += x; }
  if (cur.length) pages.push(cur);
  if (pages.length % 2) pages.push('<div class="cdpin cdpend">' + sticker('sparkles', 'huge') + '<p>' + (c.isRecipient ? 'With love from your crew.' : 'That’s everyone so far.') + '</p></div>');
  return pages.map((p) => (typeof p === 'string' ? p : '<div class="cdpin cdpnotes">' + p.map((s) => noteHtml(c, s, 'cdpnote')).join('') + '</div>'));
}
const BK = { s: 0, pages: [], busy: false };
const spreads = () => BK.pages.length / 2 + 1;
const coverPage = (c) => '<div class="cdpcover cdcover cv-' + esc(c.cover) + '">' + coverArt(c.cover, c.id, 'tall') + '<div class="cdctext"><h1>' + esc(c.title) + '</h1>' + (c.isRecipient ? '<p>Open your card</p>' : '') + '</div></div>';
function sideOf(s, side) { const c = C.card; if (s === 0) return side === 'r' ? coverPage(c) : ''; return BK.pages[(s - 1) * 2 + (side === 'l' ? 0 : 1)] || ''; }
function paintBook() {
  const b = $('#cdBook'); if (!b) return;
  b.classList.toggle('closed', BK.s === 0);
  $('#cdL').innerHTML = sideOf(BK.s, 'l'); $('#cdR').innerHTML = sideOf(BK.s, 'r');
  const n = spreads() - 1, no = $('#cdPgNo');
  if (no) no.textContent = BK.s === 0 ? (C.card.isRecipient ? 'Click the card to open it' : 'The front of the card') : 'Pages ' + (BK.s * 2 - 1) + '–' + BK.s * 2 + ' of ' + BK.pages.length;
  const pv = $('#cdPrev'), nx = $('#cdNext'); if (pv) pv.disabled = BK.s === 0; if (nx) nx.disabled = BK.s >= n;
}
// turn one page: a leaf with the page on its front and the next one on its back swings across the spine
function turn(dir) {
  const b = $('#cdBook'), to = BK.s + dir; if (!b || BK.busy || to < 0 || to > spreads() - 1) return;
  BK.busy = true;
  const fwd = dir > 0, leaf = document.createElement('div');
  leaf.className = 'cdleaf ' + (fwd ? 'r' : 'l');
  leaf.innerHTML = '<div class="cdface front cdpg ' + (fwd ? 'cdpr' : 'cdpl') + '">' + sideOf(BK.s, fwd ? 'r' : 'l') + '</div><div class="cdface back cdpg ' + (fwd ? 'cdpl' : 'cdpr') + '">' + sideOf(to, fwd ? 'l' : 'r') + '</div>';
  // underneath: the side that isn't turning stays, the other side already shows what's under the leaf
  if (fwd) $('#cdR').innerHTML = sideOf(to, 'r'); else $('#cdL').innerHTML = sideOf(to, 'l');
  b.appendChild(leaf);
  const opening = BK.s === 0 && fwd, closing = to === 0;
  requestAnimationFrame(() => requestAnimationFrame(() => { leaf.classList.add('go'); if (opening) b.classList.remove('closed'); if (closing) b.classList.add('closed'); }));
  setTimeout(() => { leaf.remove(); BK.s = to; BK.busy = false; paintBook(); }, 760);
  if (opening && C.card.isRecipient && C.card.firstOpen) { C.card.firstOpen = false; setTimeout(() => playEffect(C.card.effect), 280); api('POST', '/api/cards/' + C.card.id + '/opened').then(() => load()).then(() => paintBadges()).catch(() => {}); }
}
ACT.cardNext = () => turn(1); ACT.cardPrev = () => turn(-1);
ACT.cardPage = (el, e) => { if (e && e.target.closest('button,a,input,img')) return; turn(el.id === 'cdL' ? -1 : 1); };
ACT.cardMode = () => { C.mode = C.mode === 'grid' ? 'book' : 'grid'; route(); };
ACT.cardReplay = () => playEffect(C.card && C.card.effect);
document.addEventListener('keydown', (e) => {
  if (!$('#cdBook') || !$('#modal').hidden || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); turn(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); turn(-1); }
});
async function viewCard(id) {
  let c; try { c = await api('GET', '/api/cards/' + id); } catch (e) { return shell('cards', '<a class="cdback" href="#/cards">' + ic('chevdown') + 'All cards</a><div class="card pad emptyc"><span class="emptyart">' + ic('gift') + '</span><p class="sub">' + esc(e.message) + ' Once a card opens, only the person it’s for can see it.</p></div>'); }
  const same = C.card && C.card.id === c.id; C.card = c; C.mode = C.mode || 'book';
  const mine = c.signs.find((s) => s.mine), grid = C.mode === 'grid';
  const modeBtn = '<button class="btn sm" data-act="cardMode">' + (grid ? ic('notes') + ' As a card' : ic('list') + ' All notes on one page') + '</button>';
  const bar = c.canManage ? '<div class="cdbar"><span><b>' + c.signs.length + '</b> of ' + c.invited.length + ' signed</span><button class="btn sm" data-act="cardWho">Who’s signed</button><span class="cdgrow"></span>' + modeBtn +
      (c.canSign ? '<button class="btn sm' + (mine ? '' : ' primary') + '" data-act="cardSign">' + ic('pencil') + (mine ? ' Your note' : ' Sign the card') + '</button>' : '') +
      '<button class="btn sm" data-act="cardEdit">Edit</button><button class="btn sm" data-act="cardNow">Open it now</button><button class="btn sm danger" data-act="cardDel">Delete</button></div>'
    : c.canSign ? '<div class="cdbar"><span class="muted">' + c.signs.length + ' of ' + c.invitedCount + ' signed. ' + esc(first(c.recipient.name)) + ' won’t see it until ' + esc(dayTxt(c.deliverOn)) + '.</span><span class="cdgrow"></span>' + modeBtn +
      '<button class="btn sm' + (mine ? '' : ' primary') + '" data-act="cardSign">' + ic('pencil') + (mine ? ' Your note' : ' Sign the card') + '</button></div>'
    : '<div class="cdbar"><span class="muted">From ' + c.signs.length + (c.signs.length === 1 ? ' person' : ' people') + ' · ' + esc(dayTxt(c.deliverOn)) + '</span><span class="cdgrow"></span>' + modeBtn + (c.effect !== 'none' ? '<button class="btn sm" data-act="cardReplay">' + ic('sparkle') + ' Play it again</button>' : '') + '</div>';
  let body;
  if (grid) {
    const sub = c.isRecipient ? 'From ' + c.signs.length + (c.signs.length === 1 ? ' person' : ' people') + ' · ' + esc(dayTxt(c.deliverOn)) : 'For <b>' + esc(c.recipient.name) + '</b> · opens ' + esc(dayTxt(c.deliverOn)) + (c.by ? ' · started by ' + esc(c.by) : '');
    const add = c.canSign && !mine ? '<button class="cdnote cdadd" data-act="cardSign">' + ic('pencil') + '<b>Sign the card</b><span>A note, and a picture or a sticker if you like</span></button>' : '';
    body = '<article class="cdcard">' + coverHtml(c, 'h1', sub) + (c.signs.length || add ? '<div class="cdgrid">' + add + c.signs.map((s) => noteHtml(c, s, 'cdnote')).join('') + '</div>' : '<p class="sub cdnone">Nobody has signed this card yet.</p>') + '</article>';
  } else {
    BK.pages = bookPages(c); if (!same) BK.s = 0; BK.s = Math.min(BK.s, spreads() - 1); BK.busy = false;
    body = '<div class="cdstage"><button class="cdnav" id="cdPrev" data-act="cardPrev" aria-label="Previous page">' + ic('chevdown') + '</button>' +
      '<div class="cdbook" id="cdBook"><div class="cdpg cdpl" id="cdL" data-act="cardPage"></div><div class="cdpg cdpr" id="cdR" data-act="cardPage"></div></div>' +
      '<button class="cdnav next" id="cdNext" data-act="cardNext" aria-label="Next page">' + ic('chevdown') + '</button></div><p class="cdpgno" id="cdPgNo"></p>';
  }
  shell('cards', '<a class="cdback" href="#/cards">' + ic('chevdown') + 'All cards</a>' + bar + body);
  if (!grid) paintBook();
  else if (c.firstOpen) { c.firstOpen = false; playEffect(c.effect); api('POST', '/api/cards/' + c.id + '/opened').then(() => load()).then(() => paintBadges()).catch(() => {}); }
}
async function view(id) { return id ? viewCard(id) : viewList(); }

ACT.cardWho = () => { const c = C.card; if (!c || !c.invited) return;
  const yes = c.invited.filter((p) => p.signed), no = c.invited.filter((p) => !p.signed), li = (p) => '<li>' + av(p.name, 'sm', p.id) + esc(p.name) + '</li>';
  modal('<h2>Who’s signed</h2><p class="sub">Everyone in ' + esc(first(c.recipient.name)) + '’s department is invited. Nobody gets a reminder, so you can nudge people yourself.</p><div class="cdwho"><div><h3>Signed (' + yes.length + ')</h3><ul>' + (yes.map(li).join('') || '<li class="muted">Nobody yet</li>') + '</ul></div>' +
    '<div><h3>Not yet (' + no.length + ')</h3><ul>' + (no.map(li).join('') || '<li class="muted">Everyone has signed</li>') + '</ul></div></div><div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-act="closeModal">Close</button></div>'); };
ACT.cardNow = async () => { const c = C.card; if (!c) return;
  if (!(await ask('Open the card now? ' + first(c.recipient.name) + ' sees it right away, and nobody else can open or sign it after that.', 'Open it now'))) return;
  try { await api('PATCH', '/api/cards/' + c.id, { deliverNow: true }); toast('The card is open for ' + first(c.recipient.name) + '.'); location.hash = '#/cards'; await load(); } catch (e) { toast(e.message); } };
ACT.cardDel = async () => { const c = C.card; if (!c) return;
  if (!(await ask('Delete this card? Everyone’s notes and pictures on it are deleted too. This can’t be undone.', 'Delete card', true))) return;
  try { await api('DELETE', '/api/cards/' + c.id); toast('Card deleted.'); location.hash = '#/cards'; } catch (e) { toast(e.message); } };

// ---------- signing ----------
function signForm() {
  const c = C.card, s = c.signs.find((x) => x.mine) || {};
  C.pic = s.picId ? { id: s.picId, url: s.pic } : null; C.sticker = s.sticker || null;
  modal('<h2>' + (s.user ? 'Edit your note' : 'Sign the card') + '</h2><p class="sub">For ' + esc(c.recipient.name) + '. You can change it until ' + esc(dayTxt(c.deliverOn)) + '.</p>' +
    '<form data-form="cardSign" class="cdform"><label class="f">Your note<textarea name="body" rows="4" maxlength="500" placeholder="Happy birthday! Thanks for always…">' + esc(s.body || '') + '</textarea></label>' +
    '<div class="f"><span class="cdlab">Add a sticker</span><div class="cdstk" id="cdStk">' + Object.keys(STK).map((k) => '<button type="button" class="cdstkb' + (C.sticker === k ? ' on' : '') + '" data-act="cardStk" data-k="' + k + '" aria-pressed="' + (C.sticker === k) + '" title="' + STK_NAME[k] + '" aria-label="' + STK_NAME[k] + '">' + sticker(k) + '</button>').join('') + '</div></div>' +
    '<div class="f"><span class="cdlab">Or a picture or GIF</span><div class="cdpicrow"><label class="btn sm">' + ic('image') + ' Choose a picture<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-change="cardPic" hidden></label><span id="cdPicPrev" class="cdpicprev"></span></div></div>' +
    '<div class="err"></div><div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">' + (s.user ? 'Save' : 'Sign') + '</button></div></form>', true);
  paintPic();
}
function paintPic() { const el = $('#cdPicPrev'); if (!el) return; el.innerHTML = C.pic ? '<img src="' + esc(C.pic.url) + '" alt=""><button type="button" class="linkbtn danger" data-act="cardPicOff">Remove picture</button>' : '';
  for (const b of document.querySelectorAll('.cdstkb')) { const on = b.dataset.k === C.sticker; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); } }
ACT.cardSign = () => { if (C.card) signForm(); };
ACT.cardStk = (b) => { C.sticker = C.sticker === b.dataset.k ? null : b.dataset.k; if (C.sticker) C.pic = null; paintPic(); };
ACT.cardPicOff = () => { C.pic = null; paintPic(); };
CHANGE.cardPic = (inp) => { const f = inp.files && inp.files[0]; inp.value = ''; if (!f) return;
  if (f.size > 3.5e6) return toast('That picture is too large (3.5 MB max).');
  const rd = new FileReader(); rd.onload = async () => { try { const r = await api('POST', '/api/cards/' + C.card.id + '/images', { data: rd.result }); C.pic = r; C.sticker = null; paintPic(); } catch (e) { toast(e.message); } }; rd.readAsDataURL(f); };
FORM.cardSign = async (d) => {
  const c = C.card; await api('PUT', '/api/cards/' + c.id + '/sign', { body: d.body, sticker: C.sticker, pic: C.pic ? C.pic.id : null });
  closeModal(); toast(c.signs.some((s) => s.mine) ? 'Your note is saved.' : 'Thanks for signing.'); await load(); route();
};
ACT.cardUnsign = async () => { const c = C.card; if (!c) return;
  try { const r = await api('DELETE', '/api/cards/' + c.id + '/sign'); await load(); route();
    toast('Your note is removed.', { label: 'Undo', fn: async () => { try { await api('PUT', '/api/cards/' + c.id + '/sign', r.was || {}); await load(); route(); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); } };

// ---------- start a card, or change one ----------
const coverPick = (cur) => '<div class="cdcovers">' + Object.entries(COVERS).map(([k, l]) => '<label class="cdcvopt"><input type="radio" name="cover" value="' + k + '"' + (k === cur ? ' checked' : '') + '><span class="cdmini cv-' + k + '">' + coverArt(k, 3) + '</span><span>' + l + '</span></label>').join('') + '</div>';
const tomorrow = () => iso(addDays(todayD(), 1));
const fxPick = (cur) => '<div class="cdfxrow"><label class="f">Opening effect<select name="effect" data-change="cardFxTouch">' + Object.entries(EFFECTS).map(([k, l]) => '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
  '<button type="button" class="btn" data-act="cardFxPrev">' + ic('sparkle') + ' Preview</button><span class="muted">Plays once when they open the card.</span></div>';
CHANGE.cardFxTouch = (el) => { el.dataset.touched = '1'; playEffect(el.value); };
ACT.cardFxPrev = (b) => { const sel = b.closest('form').effect; playEffect(sel && sel.value); };
ACT.cardStart = async (b) => {
  let P; try { P = await api('GET', '/api/cards/people'); } catch (e) { return toast(e.message); }
  C.people = P.people; const pre = b && b.dataset && b.dataset.user ? +b.dataset.user : null, occ = (b && b.dataset && b.dataset.occ) || 'birthday';
  if (!P.people.length) return toast('There’s nobody you can start a card for yet.');
  const opt = (p) => '<option value="' + p.id + '"' + (p.id === pre ? ' selected' : '') + '>' + esc(p.name) + '</option>', ag = P.people.filter((p) => p.role === 'agent'), mg = P.people.filter((p) => p.role !== 'agent');
  modal('<h2>Start a card</h2><p class="sub">Everyone in their department can sign it. They won’t see it until the day it opens.</p><form data-form="cardStart" class="cdform">' +
    '<div class="cdtwo"><label class="f">For<select name="recipientId" data-change="cardWhoFill" required>' + (pre ? '' : '<option value="">Pick someone</option>') + (ag.length ? '<optgroup label="Agents">' + ag.map(opt).join('') + '</optgroup>' : '') + (mg.length ? '<optgroup label="Managers">' + mg.map(opt).join('') + '</optgroup>' : '') + '</select></label>' +
    '<label class="f">Occasion<select name="occasion" data-change="cardWhoFill">' + Object.entries(OCC).map(([k, l]) => '<option value="' + k + '"' + (k === occ ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label></div>' +
    '<label class="f" id="cdLabel" hidden>What’s the occasion?<input name="label" maxlength="40" placeholder="Promotion, New home, Graduation…"></label>' +
    '<div class="cdtwo"><label class="f">Opens on<input type="date" name="deliverOn" min="' + tomorrow() + '" required></label><label class="f"><span id="cdTitleLab">Title (optional)</span><input name="title" maxlength="80" placeholder="Happy birthday, Jake!"></label></div><p class="muted cdhint" id="cdHint"></p>' +
    '<div class="f"><span class="cdlab">Cover</span>' + coverPick('confetti') + '</div>' + fxPick(EFFECT_FOR[occ] || 'confetti') + '<div class="err"></div><div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Start the card</button></div></form>', true);
  fillWho();
};
const DEF = { birthday: 'Happy birthday, {n}!', anniversary: 'Happy work anniversary, {n}!', farewell: 'We’ll miss you, {n}!', thanks: 'Thank you, {n}!', getwell: 'Get well soon, {n}!',
  congrats: 'Congratulations, {n}!', welcome: 'Welcome to the team, {n}!', newbaby: 'Congratulations on the new baby, {n}!', retirement: 'Happy retirement, {n}!', holiday: 'Happy holidays, {n}!', custom: 'Congrats on the promotion, {n}!' };
function fillWho() {
  const f = $('form[data-form=cardStart]'); if (!f) return; const p = (C.people || []).find((x) => x.id === +f.recipientId.value), occ = f.occasion.value;
  f.title.placeholder = DEF[occ].replace('{n}', p ? first(p.name) : 'Jake');
  if (!f.effect.dataset.touched) f.effect.value = EFFECT_FOR[occ] || 'confetti';   // the effect follows the occasion until someone picks one
  const custom = occ === 'custom'; $('#cdLabel').hidden = !custom; f.label.required = custom; f.title.required = custom; $('#cdTitleLab').textContent = custom ? 'Title' : 'Title (optional)';
  const hint = $('#cdHint'); hint.textContent = '';
  if (p && occ === 'birthday' && p.next) { if (p.next > iso(todayD())) { f.deliverOn.value = p.next; hint.textContent = first(p.name) + '’s birthday is ' + dayTxt(p.next) + ', so the card opens then.'; } else hint.textContent = first(p.name) + '’s birthday is today. Pick a day for the card to open.'; }
  else if (p && occ === 'anniversary' && p.started) { const md = p.started.slice(5), y = todayD().getFullYear(); let n = y + '-' + md; if (n <= iso(todayD())) n = (y + 1) + '-' + md;
    f.deliverOn.value = n; hint.textContent = first(p.name) + '’s ' + (+n.slice(0, 4) - +p.started.slice(0, 4)) + '-year work anniversary is ' + dayTxt(n) + ', so the card opens then.'; }
  else if (p && occ === 'birthday') hint.textContent = 'You don’t have ' + first(p.name) + '’s birthday. You can add it under Birthdays.';
}
CHANGE.cardWhoFill = () => fillWho();
FORM.cardStart = async (d) => {
  try { const r = await api('POST', '/api/cards', { recipientId: +d.recipientId, occasion: d.occasion, label: d.label, cover: d.cover, title: d.title, deliverOn: d.deliverOn, effect: d.effect }); closeModal(); toast('Card started. Sign it first if you like.'); await load(); location.hash = '#/cards/' + r.id; }
  catch (e) { if (e.id) { closeModal(); toast(e.message); location.hash = '#/cards/' + e.id; return; } throw e; }
};
ACT.cardEdit = () => { const c = C.card; if (!c) return;
  modal('<h2>Edit the card</h2><form data-form="cardEdit" class="cdform"><div class="cdtwo"><label class="f">Opens on<input type="date" name="deliverOn" min="' + tomorrow() + '" value="' + esc(c.deliverOn) + '" required></label>' +
    '<label class="f">' + (c.occasion === 'custom' ? 'Title' : 'Title (optional)') + '<input name="title" maxlength="80" value="' + esc(c.customTitle || '') + '" placeholder="' + esc((DEF[c.occasion] || '').replace('{n}', first(c.recipient.name))) + '"' + (c.occasion === 'custom' ? ' required' : '') + '></label></div>' +
    '<div class="f"><span class="cdlab">Cover</span>' + coverPick(c.cover) + '</div>' + fxPick(c.effect) + '<div class="err"></div><div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>', true); };
FORM.cardEdit = async (d) => { await api('PATCH', '/api/cards/' + C.card.id, { cover: d.cover, title: d.title, deliverOn: d.deliverOn, effect: d.effect }); closeModal(); toast('Card saved.'); route(); };

// ---------- birthdays: your own in Account, your people's in Cards › Birthdays ----------
const mdPick = (uid, md) => { const m = md ? +md.slice(0, 2) : 0, dd = md ? +md.slice(3) : 0;
  return '<span class="cdmd"><select data-change="cardBday" data-user="' + uid + '" data-part="m" aria-label="Month"><option value="">Month</option>' + MONTHS.map((x, i) => '<option value="' + (i + 1) + '"' + (i + 1 === m ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>' +
    '<select data-change="cardBday" data-user="' + uid + '" data-part="d" aria-label="Day"><option value="">Day</option>' + Array.from({ length: 31 }, (_, i) => '<option' + (i + 1 === dd ? ' selected' : '') + '>' + (i + 1) + '</option>').join('') + '</select></span>'; };
CHANGE.cardBday = async (el) => {
  const box = el.closest('.cdmd'), m = box.querySelector('[data-part=m]').value, d = box.querySelector('[data-part=d]').value, uid = el.dataset.user;
  if ((m && !d) || (!m && d)) return;   // wait for both (or both cleared)
  const md = m ? String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0') : null;
  try { await api('PUT', uid === 'me' ? '/api/me/birthday' : '/api/cards/birthdays/' + uid, { birthday: md }); toast(md ? 'Birthday saved: ' + mdTxt(md) + '.' : 'Birthday removed.'); }
  catch (e) { toast(e.message); }
};
ACT.cardBdays = async () => {
  let P; try { P = await api('GET', '/api/cards/people'); } catch (e) { return toast(e.message); }
  const canSet = (p) => p.role === 'agent' || S.me.role === 'director';   // a manager's birthday is set by them or their director
  const rows = P.people.map((p) => '<div class="cdbrow">' + av(p.name, 'sm', p.id) + '<b>' + esc(p.name) + '</b><span class="cdgrow"></span>' + (canSet(p) ? '<span class="cdbset"><small>Birthday</small>' + mdPick(p.id, p.birthday) + '</span><span class="cdbset"><small>Started work</small><input type="date" data-change="cardStarted" data-user="' + p.id + '" value="' + esc(p.started || '') + '" max="' + iso(todayD()) + '" aria-label="Started work"></span>' : '<span class="muted">Only their director sets these</span>') + '</div>').join('');
  modal('<h2>Birthdays and start dates</h2><p class="sub">A birthday is just the month and day; a start date counts work anniversaries. Only the person, their managers and their director see them. They fill in the day when you start a card, and show under <b>Coming up</b> and on the Celebrations card three weeks ahead.</p><div class="cdblist">' + (rows || '<p class="muted">Nobody here yet.</p>') + '</div><div class="row" style="justify-content:flex-end;margin-top:16px"><button type="button" class="btn" data-act="closeModal">Close</button></div>', true);
};
CHANGE.cardStarted = async (el) => {
  try { const r = await api('PUT', '/api/cards/started/' + el.dataset.user, { started: el.value || null }); toast(r.started ? 'Start date saved: ' + dayTxt(r.started) + '.' : 'Start date removed.'); } catch (e) { toast(e.message); }
};
async function bdayPaint() {
  const box = $('#bdayBox'); if (!box) return;
  let r; try { r = await api('GET', '/api/me/birthday'); } catch { box.remove(); return; }
  box.innerHTML = '<h2>Birthday</h2><p class="sub" style="font-size:13px;margin:2px 0 12px">Optional, just the month and day. Your managers and director see it so they can start a card for you. Nobody else does.</p>' + mdPick('me', r.birthday);
}

// ---------- Home: "Cards to sign" and the notice for a card that just opened ----------
const homeData = () => api('GET', '/api/cards');
function homeBanner(d) {
  const x = d && d.received.find((r) => !r.opened); if (!x) return '';
  return '<a class="cdgot" href="#/cards/' + x.id + '">' + sticker({ birthday: 'cake', farewell: 'balloons', thanks: 'heart', getwell: 'flowers', anniversary: 'trophy', congrats: 'medal', welcome: 'sparkles', newbaby: 'heart', retirement: 'sun', holiday: 'gift' }[x.occasion] || 'sparkles') +
    '<span><b>You have a card!</b> ' + x.from + (x.from === 1 ? ' person' : ' people') + ' signed your ' + occOf(x.occasion, x.occLabel) + ' card.</span><span class="btn sm primary">Open it</span></a>';
}
function homeCelebrate(d) {
  if (!d || !d.soon || !d.soon.length) return '';
  return '<section class="card pad dash dceleb"><div class="between"><h2>Celebrations</h2><a class="dashlink" href="#/cards">Cards</a></div>' + d.soon.slice(0, 6).map((p) => '<div class="arow cdhrow">' + sticker(p.kind === 'anniversary' ? 'trophy' : 'cake') +
    '<span class="atext"><span><b>' + esc(p.name) + '</b>’s ' + esc(celebWhat(p)) + '</span><span class="muted">' + esc(dayTxt(p.on)) + '</span></span>' +
    (p.card ? '<span class="cdsigned">' + ic('checkc') + ' Card started</span>' : '<button class="btn sm" data-act="cardStart" data-user="' + p.id + '" data-occ="' + p.kind + '">Start a card</button>') + '</div>').join('') + '</section>';
}
function homeCard(d) {
  if (!d) return '';
  const sign = d.toSign.filter((x) => !x.mine).slice(0, 4), soon = d.soon.filter((p) => !p.card).slice(0, 3);
  if (!sign.length && !soon.length) return '';
  const rows = sign.map((x) => '<a class="arow cdhrow" href="#/cards/' + x.id + '">' + av(x.recipient.name, 'sm', x.recipient.id) + '<span class="atext"><span><b>' + esc(x.recipient.name) + '</b>’s ' + occOf(x.occasion, x.occLabel) + ' card</span><span class="muted">Opens ' + esc(dayTxt(x.deliverOn)) + ' · ' + x.signed + ' signed</span></span><span class="btn sm">Sign</span></a>').join('') +
    soon.map((p) => '<div class="arow cdhrow">' + av(p.name, 'sm', p.id) + '<span class="atext"><span><b>' + esc(p.name) + '</b>’s birthday</span><span class="muted">' + esc(dayTxt(p.on)) + '</span></span><button class="btn sm" data-act="cardStart" data-user="' + p.id + '" data-occ="birthday">Start a card</button></div>').join('');
  return '<section class="card pad dash dattn"><div class="between"><h2>' + (sign.length ? 'Cards to sign' : 'Birthdays coming up') + '</h2><a class="dashlink" href="#/cards">All cards</a></div>' + rows + '</section>';
}

window.CDCARDS = { load, view, homeData, homeBanner, homeCard, homeCelebrate, bdayPaint, occWord: (x) => occOf(x.occasion, x.occLabel) };
})();
