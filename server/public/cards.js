'use strict';
// Cards (birthdays and other occasions): Team › Cards, one card's page (signing with a note and a picture, GIF or
// sticker), Start a card, birthdays (Account and the Birthdays window), and the two Home pieces: "Cards to sign" and the
// "You have a card" notice. The server (server/cards.js) decides who sees what: a card is never sent to its recipient
// before its day, and after that only to them. Stickers, covers and the confetti ship here, drawn in theme colors.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, S, helpLink, av, ask, route } = window.CD;
const C = { list: null, card: null, pic: null, sticker: null, people: null };
const OCC = { birthday: 'Birthday', anniversary: 'Work anniversary', farewell: 'Farewell', thanks: 'Thank you', getwell: 'Get well', congrats: 'Congratulations', welcome: 'Welcome', newbaby: 'New baby', retirement: 'Retirement', holiday: 'Holidays', sympathy: 'Sympathy', custom: 'Something else…' };
const COVERS = { confetti: 'Confetti', balloons: 'Balloons', cake: 'Cake', stars: 'Stars', hearts: 'Hearts', flowers: 'Flowers', sunburst: 'Sunburst', dots: 'Dots', waves: 'Waves', rainbow: 'Rainbow', snow: 'Snow', night: 'Night sky', fireworks: 'Fireworks', bubbles: 'Bubbles', leaves: 'Leaves', stripes: 'Stripes', sunset: 'Sunset', party: 'Party', winter: 'Winter', ocean: 'Ocean', kraft: 'Kraft paper', lilies: 'Lilies', dusk: 'Quiet dusk',
  gingham: 'Gingham', zigzag: 'Zigzag', geo: 'Triangles', pastel: 'Pastel', elegant: 'Gold border', ribbon: 'Gift ribbon', bokeh: 'Soft lights', galaxy: 'Galaxy', aurora: 'Northern lights', mountains: 'Mountains', beach: 'Beach', sunrise: 'Sunrise', clouds: 'Clouds', spring: 'Spring', garden: 'Garden', autumn: 'Autumn', paws: 'Paw prints', pets: 'Pets', coffeebreak: 'Coffee break', winner: 'Winner', music: 'Music', travel: 'Travel', grad: 'Graduation', crew: 'Support crew', candlelight: 'Candlelight', doves: 'Doves',
  rain: 'Gentle rain', mist: 'Morning mist', stillwater: 'Still water', evening: 'Evening sky', slate: 'Slate', linen: 'Linen', feathers: 'Feathers', remembrance: 'Remembrance', plain: 'Plain' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayTxt = (s) => nice(parse(s)) + (parse(s).getFullYear() !== todayD().getFullYear() ? ', ' + parse(s).getFullYear() : '');
const mdTxt = (md) => (md ? MON[+md.slice(0, 2) - 1] + ' ' + +md.slice(3) : '');
const first = (n) => String(n || '').split(' ')[0];
// a sympathy card (a loss): quiet covers, no opening effect, gentle stickers only, and no exclamation marks
const GENTLE = ['heart', 'flowers', 'lily', 'dove', 'candle', 'plant', 'sun', 'moon', 'star', 'rainbow', 'coffee', 'cat', 'dog', 'rose', 'tulip', 'butterfly', 'bird', 'cloud', 'leaf', 'feather', 'sunrise', 'teacup', 'envelope'],
  QUIET_COVERS = ['lilies', 'dusk', 'candlelight', 'doves', 'rain', 'mist', 'stillwater', 'evening', 'slate', 'linen', 'feathers', 'remembrance', 'clouds', 'mountains', 'sunrise', 'elegant', 'leaves', 'waves', 'plain'];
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
  dove: '<path d="M6 30c8-2 14 0 19 5 3-12 12-20 26-22-3 9-2 17 3 25 2 4 0 9-5 11-9 4-21 3-29-4-5-4-9-9-14-15z" class="skwh sko"/><path d="M25 35c6-9 14-15 26-22-10 8-15 16-17 26" class="skl skt"/><path d="M49 49l9 5-10 1z" class="sk3"/><circle cx="46" cy="40" r="1.6" class="skd"/><path d="M6 30l-4 5 9-1z" class="skwh sko"/><path d="M30 55c3 4 3 6 2 8M24 52c-2 4-5 5-8 5" class="skl skt sk0s"/>',
  candle: '<rect x="22" y="26" width="20" height="30" rx="3" class="skwh sko"/><path d="M22 34q5 4 10 0t10 0" class="skl skt"/><rect x="14" y="55" width="36" height="5" rx="2.5" class="skc"/><path d="M32 26v-5" class="skl skds"/><path d="M32 4c5 6 6 10 4 14a4.5 4.5 0 0 1-8 0c-2-4-1-8 4-14z" class="sk3"/><path d="M32 11c2 3 2.5 5 1.5 7a1.7 1.7 0 0 1-3 0c-1-2-.5-4 1.5-7z" class="skh"/>',
  lily: '<path d="M32 36v24M32 50q-9-1-12-9 9 0 12 9M32 46q8-2 10-9-8 1-10 9" class="skl sk0s"/><path d="M32 36C22 34 14 26 12 14c9 2 16 8 20 22z" class="skwh sko"/><path d="M32 36c10-2 18-10 20-22-9 2-16 8-20 22z" class="skwh sko"/><path d="M32 36c-6-8-6-20 0-30 6 10 6 22 0 30z" class="skwh sko"/><path d="M32 34V20M29 30l-4-8M35 30l4-8" class="skl skt sk3s"/><circle cx="32" cy="19" r="1.8" class="sk3"/><circle cx="24.5" cy="21" r="1.6" class="sk3"/><circle cx="39.5" cy="21" r="1.6" class="sk3"/>',
  balloon: '<path d="M32 44c-2 6 3 10 0 16" class="skl"/><ellipse cx="32" cy="24" rx="16" ry="20" class="sk2"/><path d="M28 43h8l-4-4z" class="sk2"/><ellipse cx="25" cy="16" rx="4" ry="7" class="skh"/>',
  rose: '<path d="M32 34v24M32 46q-9 0-11-8 9 0 11 8M32 50q8-1 10-8-8 1-10 8" class="skl sk0s"/><circle cx="32" cy="22" r="14" class="sk2"/><path d="M32 12c5 2 8 6 7 11-3 4-9 5-13 2 0-5 2-10 6-13zM23 20c2 6 8 9 15 6" class="skl skt skws"/>',
  tulip: '<path d="M32 32v26M32 48q-10-2-12-12 10 2 12 12M32 44q9-2 11-11-9 2-11 11" class="skl sk0s"/><path d="M20 10l6 6 6-8 6 8 6-6c2 12-2 24-12 24S18 22 20 10z" class="sk2"/>',
  sunflower: '<path d="M32 36v24M32 50q-8-1-10-8 8 0 10 8" class="skl sk0s"/><g class="sk3"><circle cx="32" cy="11" r="6"/><circle cx="40" cy="14" r="6"/><circle cx="43" cy="22" r="6"/><circle cx="40" cy="30" r="6"/><circle cx="32" cy="33" r="6"/><circle cx="24" cy="30" r="6"/><circle cx="21" cy="22" r="6"/><circle cx="24" cy="14" r="6"/></g><circle cx="32" cy="22" r="8" class="skc"/>',
  butterfly: '<path d="M32 30C26 16 10 10 8 20c-2 9 8 14 24 12zM32 30c6-14 22-20 24-10 2 9-8 14-24 12z" class="sk1"/><path d="M32 34c-10 0-18 6-14 14 4 7 12 2 14-10zM32 34c10 0 18 6 14 14-4 7-12 2-14-10z" class="sk2"/><path d="M32 18v30" class="skl skds"/><path d="M32 18l-5-8M32 18l5-8" class="skl skt"/>',
  bee: '<ellipse cx="22" cy="18" rx="9" ry="6" class="skg sko" transform="rotate(-25 22 18)"/><ellipse cx="40" cy="16" rx="9" ry="6" class="skg sko" transform="rotate(20 40 16)"/><ellipse cx="32" cy="38" rx="18" ry="14" class="sk3"/><rect x="24" y="26" width="4" height="24" rx="2" class="skd"/><rect x="34" y="25" width="4" height="26" rx="2" class="skd"/><circle cx="45" cy="36" r="1.8" class="skd"/><path d="M14 38l-8-2" class="skl skds"/>',
  bird: '<path d="M12 36c0-12 10-20 22-18 10 2 16 10 14 20-2 9-11 14-21 12-9-2-15-7-15-14z" class="sk1"/><path d="M46 30l12 2-11 5z" class="sk3"/><circle cx="40" cy="28" r="2.2" class="skd"/><path d="M14 34L4 28l6 12z" class="sk1 skdk"/><path d="M22 36q8 8 16 0" class="skl skt skws"/><path d="M26 50v8M34 50v8" class="skl skt"/>',
  owl: '<ellipse cx="32" cy="36" rx="20" ry="22" class="skc"/><path d="M14 22l4-14 10 8zM50 22l-4-14-10 8z" class="skc"/><circle cx="24" cy="28" r="8" class="skwh"/><circle cx="40" cy="28" r="8" class="skwh"/><circle cx="24" cy="28" r="3.5" class="skd"/><circle cx="40" cy="28" r="3.5" class="skd"/><path d="M29 34h6l-3 6z" class="sk3"/><path d="M22 46q5 4 10 0t10 0" class="skl skt skws"/>',
  bunny: '<ellipse cx="24" cy="14" rx="5" ry="13" class="skg sko"/><ellipse cx="40" cy="14" rx="5" ry="13" class="skg sko"/><circle cx="32" cy="40" r="18" class="skg sko"/><circle cx="25" cy="36" r="2.2" class="skd"/><circle cx="39" cy="36" r="2.2" class="skd"/><path d="M30 43h4l-2 3z" class="sk2"/><path d="M32 46q-3 4-6 2M32 46q3 4 6 2" class="skl skt skds"/>',
  bear: '<circle cx="16" cy="18" r="8" class="skc"/><circle cx="48" cy="18" r="8" class="skc"/><circle cx="32" cy="36" r="22" class="skc"/><ellipse cx="32" cy="43" rx="10" ry="8" class="skp"/><circle cx="24" cy="32" r="2.4" class="skd"/><circle cx="40" cy="32" r="2.4" class="skd"/><ellipse cx="32" cy="40" rx="3.5" ry="2.5" class="skd"/><path d="M32 42v3M28 47q4 3 8 0" class="skl skt skds"/>',
  penguin: '<ellipse cx="32" cy="34" rx="18" ry="24" class="skd"/><ellipse cx="32" cy="38" rx="11" ry="17" class="skwh"/><circle cx="26" cy="22" r="2" class="skwh"/><circle cx="38" cy="22" r="2" class="skwh"/><path d="M28 27h8l-4 5z" class="sk3"/><ellipse cx="25" cy="58" rx="6" ry="3" class="sk3"/><ellipse cx="39" cy="58" rx="6" ry="3" class="sk3"/>',
  fish: '<path d="M8 32c8-14 26-16 38-6l12-8v28l-12-8c-12 10-30 8-38-6z" class="sk1"/><circle cx="20" cy="28" r="2.4" class="skwh"/><path d="M30 24q5 8 0 16" class="skl skt skws"/>',
  whale: '<path d="M6 36c0-12 12-18 26-18 12 0 20 6 22 16l6-6v14c-4 8-14 12-28 12C16 54 6 48 6 36z" class="sk1"/><circle cx="18" cy="34" r="2" class="skwh"/><path d="M12 44q10 6 22 2" class="skl skt skws"/><path d="M30 14c0-5-4-6-6-8M30 14c0-5 4-6 6-8" class="skl skt sk1s"/>',
  turtle: '<ellipse cx="16" cy="50" rx="4" ry="6" class="skc"/><ellipse cx="42" cy="50" rx="4" ry="6" class="skc"/><circle cx="54" cy="34" r="7" class="skc"/><circle cx="56" cy="32" r="1.5" class="skd"/><ellipse cx="30" cy="36" rx="20" ry="14" class="sk0"/><path d="M18 30l8 6-4 8M30 24v10l8 6M42 30l-6 6" class="skl skt skws"/>',
  paw: '<ellipse cx="32" cy="42" rx="14" ry="11" class="skc"/><ellipse cx="14" cy="28" rx="6" ry="8" class="skc"/><ellipse cx="26" cy="16" rx="6" ry="8" class="skc"/><ellipse cx="40" cy="16" rx="6" ry="8" class="skc"/><ellipse cx="51" cy="28" rx="6" ry="8" class="skc"/>',
  cloud: '<path d="M18 46a12 12 0 0 1 2-24 16 16 0 0 1 30 4 10 10 0 0 1-2 20z" class="skg sko"/>',
  umbrella: '<path d="M6 32a26 26 0 0 1 52 0q-6.5-6-13 0q-6.5-6-13 0q-6.5-6-13 0q-6.5-6-13 0z" class="sk2"/><path d="M32 6v4M32 32v20a5 5 0 0 1-10 0" class="skl skds"/>',
  snowflake: '<path d="M32 6v52M9.5 19l45 26M9.5 45l45-26M32 14l-6-5M32 14l6-5M32 50l-6 5M32 50l6 5" class="skl sk1s"/>',
  leaf: '<path d="M12 52C8 28 24 10 54 10c0 30-18 46-42 42z" class="sk0"/><path d="M12 52C24 38 36 26 48 16M24 40V28M34 31V19M26 38h12M36 28h10" class="skl skt skws"/>',
  feather: '<path d="M12 54C10 30 26 10 54 8c0 26-16 42-34 44z" class="skg sko"/><path d="M10 58L46 16M22 44h10M28 36h12M34 28h10" class="skl skt"/>',
  clover: '<path d="M32 34v24" class="skl sk0s"/><g class="sk0"><circle cx="24" cy="18" r="9"/><circle cx="40" cy="18" r="9"/><circle cx="18" cy="32" r="9"/><circle cx="46" cy="32" r="9"/><circle cx="32" cy="27" r="8"/></g>',
  mushroom: '<path d="M24 34h16l3 22H21z" class="skwh sko"/><path d="M6 36C6 20 18 8 32 8s26 12 26 28z" class="sk2"/><circle cx="22" cy="24" r="4.5" class="skwh"/><circle cx="38" cy="18" r="3.5" class="skwh"/><circle cx="46" cy="29" r="3" class="skwh"/>',
  cactus: '<rect x="25" y="8" width="14" height="44" rx="7" class="sk0"/><rect x="12" y="20" width="8" height="18" rx="4" class="sk0"/><rect x="12" y="30" width="16" height="8" rx="4" class="sk0"/><rect x="44" y="16" width="8" height="18" rx="4" class="sk0"/><rect x="36" y="26" width="16" height="8" rx="4" class="sk0"/><path d="M18 50h28l-3 10H21z" class="skc"/><path d="M32 14v6M32 26v6M32 38v6" class="skl skt skws"/>',
  sunrise: '<path d="M8 44a24 24 0 0 1 48 0z" class="sk3"/><path d="M32 8v6M10 20l5 5M54 20l-5 5" class="skl sk3s"/><path d="M4 50h56M12 58h40" class="skl sk1s"/>',
  mountain: '<path d="M4 54L24 18l10 16 8-12 18 32z" class="sk1 skdk"/><path d="M24 18l7 11-5 3-4-4-5 5z" class="skwh"/><circle cx="50" cy="14" r="6" class="sk3"/>',
  fire: '<path d="M32 4c4 10 16 16 16 32a16 16 0 0 1-32 0c0-8 4-12 8-16 0 6 2 8 4 10 0-10 2-18 4-26z" class="sk2"/><path d="M32 30c3 5 8 8 8 14a8 8 0 0 1-16 0c0-4 2-6 4-8 1 2 2 3 3 3 0-4 0-6 1-9z" class="sk3"/><path d="M14 58h36" class="skl skds"/>',
  apple: '<path d="M32 20c-6-6-20-4-20 12 0 12 8 24 14 24 3 0 3-2 6-2s3 2 6 2c6 0 14-12 14-24 0-16-14-18-20-12z" class="sk2"/><path d="M32 20c0-6 2-10 6-12" class="skl skds"/><path d="M36 12c4-6 10-6 14-4-2 6-8 8-14 4z" class="sk0"/>',
  cherry: '<path d="M22 40C24 24 34 12 46 8M42 42C42 28 44 16 46 8" class="skl sk0s"/><circle cx="20" cy="46" r="11" class="sk2"/><circle cx="44" cy="48" r="11" class="sk2"/><ellipse cx="16" cy="42" rx="2.5" ry="4" class="skh"/><ellipse cx="40" cy="44" rx="2.5" ry="4" class="skh"/><path d="M46 8c6-2 10 0 12 4-5 3-9 2-12-4z" class="sk0"/>',
  lemon: '<path d="M8 34c0-14 12-22 24-22 8 0 14 2 18 6l6-2-2 6c4 6 4 14 0 20-6 10-18 12-28 10C14 50 8 44 8 34z" class="sk3"/><ellipse cx="22" cy="26" rx="4" ry="7" class="skh" transform="rotate(40 22 26)"/>',
  watermelon: '<path d="M4 22a28 28 0 0 0 56 0z" class="sk0"/><path d="M9 22a23 23 0 0 0 46 0z" class="sk2"/><g class="skd"><ellipse cx="22" cy="30" rx="1.6" ry="2.6"/><ellipse cx="32" cy="35" rx="1.6" ry="2.6"/><ellipse cx="42" cy="30" rx="1.6" ry="2.6"/></g>',
  burger: '<path d="M8 28c0-12 10-18 24-18s24 6 24 18z" class="sk3 skdk"/><rect x="6" y="30" width="52" height="6" rx="3" class="sk0"/><rect x="8" y="37" width="48" height="8" rx="4" class="skc"/><path d="M8 46h48v4a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z" class="sk3 skdk"/><circle cx="22" cy="19" r="1.4" class="skwh"/><circle cx="32" cy="16" r="1.4" class="skwh"/><circle cx="42" cy="20" r="1.4" class="skwh"/>',
  taco: '<path d="M10 40c2-12 6-16 10-12 3-8 9-9 13-3 4-6 10-5 13 1 4-2 8 4 8 14z" class="sk0"/><circle cx="22" cy="36" r="3" class="sk2"/><circle cx="36" cy="33" r="3" class="sk2"/><circle cx="46" cy="38" r="2.5" class="sk2"/><path d="M4 50a28 28 0 0 1 56 0z" class="sk3"/>',
  popcorn: '<g class="sk3"><circle cx="20" cy="22" r="7"/><circle cx="32" cy="16" r="8"/><circle cx="44" cy="22" r="7"/><circle cx="26" cy="12" r="5"/><circle cx="39" cy="11" r="5"/></g><path d="M16 28h32l-5 30H21z" class="skwh sko"/><path d="M22 28l3 30h5V28zM34 28v30h5l3-30z" class="sk2"/>',
  candy: '<path d="M19 32L6 22v20zM45 32l13-10v20z" class="sk2 skdk"/><circle cx="32" cy="32" r="13" class="sk2"/><path d="M24 26q8 6 0 12M32 22q8 10 0 20" class="skl skt skws"/>',
  lollipop: '<path d="M32 40v20" class="skl skds"/><circle cx="32" cy="24" r="18" class="skp"/><path d="M32 24a6 6 0 1 1 6 6 12 12 0 1 1-12-12" class="skl sk2s"/>',
  toast: '<path d="M10 10h16l-2 16a6 6 0 0 1-12 0z" class="skg sko" transform="rotate(-12 18 20)"/><path d="M38 10h16l-2 16a6 6 0 0 1-12 0z" class="skg sko" transform="rotate(12 46 20)"/><path d="M20 32l3 20M44 32l-3 20M15 54h16M33 54h16" class="skl"/><path d="M32 4v6M26 6l2 5M38 6l-2 5" class="skl skt sk3s"/>',
  teacup: '<path d="M24 10c-3 4 3 6 0 10M34 8c-3 4 3 6 0 10" class="skl"/><path d="M46 30h4a6 6 0 0 1 0 12h-6" class="skl"/><path d="M10 26h36v10a16 16 0 0 1-16 16h-4a16 16 0 0 1-16-16z" class="skwh sko"/><rect x="6" y="54" width="44" height="4" rx="2" class="skd"/><path d="M12 33h32" class="skl skt sk1s"/>',
  pumpkin: '<path d="M32 18v-8" class="skl sk0s"/><ellipse cx="32" cy="38" rx="26" ry="20" class="skc"/><path d="M32 18c-8 6-8 34 0 40M32 18c8 6 8 34 0 40M18 22c-8 8-8 24 0 32M46 22c8 8 8 24 0 32" class="skl skt skws"/>',
  egg: '<path d="M32 6c12 0 20 18 20 30a20 20 0 0 1-40 0C12 24 20 6 32 6z" class="skp"/><path d="M14 30q4.5-5 9 0t9 0 9 0 9 0M13 42q4.5 5 9.5 0t9.5 0 9.5 0 9.5 0" class="skl skt sk1s"/>',
  book: '<path d="M6 14c10-4 18-2 26 4v36c-8-6-16-8-26-4z" class="sk1"/><path d="M58 14c-10-4-18-2-26 4v36c8-6 16-8 26-4z" class="sk1 skdk"/><path d="M12 22q8-2 14 2M12 30q8-2 14 2M38 24q6-4 14-2M38 32q6-4 14-2" class="skl skt skws"/>',
  pencil: '<g transform="rotate(45 32 32)"><rect x="26" y="6" width="12" height="8" rx="2" class="sk2"/><rect x="26" y="14" width="12" height="32" class="sk3"/><path d="M26 46h12l-6 12z" class="skp"/><path d="M30 54h4l-2 4z" class="skd"/></g>',
  headset: '<path d="M12 36V30a20 20 0 0 1 40 0v6" class="skl skds"/><rect x="6" y="32" width="12" height="18" rx="5" class="sk1"/><rect x="46" y="32" width="12" height="18" rx="5" class="sk1"/><path d="M52 50c0 6-6 8-14 8" class="skl skds"/><rect x="28" y="54" width="12" height="7" rx="3.5" class="skd"/>',
  laptop: '<rect x="12" y="12" width="40" height="28" rx="3" class="skd"/><rect x="16" y="16" width="32" height="20" rx="1" class="sk1"/><path d="M4 44h56l-4 8H8z" class="skg sko"/><path d="M26 26l4 4 8-8" class="skl skws"/>',
  clock: '<circle cx="32" cy="32" r="25" class="skwh"/><circle cx="32" cy="32" r="25" class="skl sk1s"/><path d="M32 16v16l10 6" class="skl skds"/>',
  key: '<path d="M33 29h26v6h-5v7h-6v-7h-4v5h-5v-5h-6z" class="sk3"/><circle cx="20" cy="32" r="13" class="sk3"/><circle cx="20" cy="32" r="5" class="skw"/>',
  camera: '<rect x="6" y="18" width="52" height="34" rx="5" class="skd"/><path d="M22 18l4-7h12l4 7z" class="skd"/><circle cx="32" cy="35" r="11" class="skg"/><circle cx="32" cy="35" r="6.5" class="sk1"/><circle cx="50" cy="26" r="2.5" class="sk3"/>',
  guitar: '<path d="M38 26L56 8" class="skl skds"/><path d="M52 4l8 8-4 4-8-8z" class="skd"/><path d="M36 24c6 4 6 10 2 13 5 8 0 19-12 19C14 56 8 48 10 40c2-8 12-6 14-10 2-5 8-8 12-6z" class="skc"/><circle cx="24" cy="42" r="5" class="skd"/>',
  soccer: '<circle cx="32" cy="32" r="25" class="skwh sko"/><path d="M32 22l9 6.5-3.5 10.5h-11L23 28.5z" class="skd"/><path d="M32 22V8M41 28.5l13-5M37.5 39l8 12M26.5 39l-8 12M23 28.5l-13-5" class="skl skt skds"/>',
  bell: '<path d="M32 8a16 16 0 0 1 16 16v12l6 10H10l6-10V24A16 16 0 0 1 32 8z" class="sk3"/><circle cx="32" cy="52" r="5" class="sk3 skdk"/><circle cx="32" cy="7" r="3" class="sk3 skdk"/><ellipse cx="24" cy="22" rx="3" ry="7" class="skh" transform="rotate(15 24 22)"/>',
  ribbon: '<path d="M22 36l-8 24 10-6 6 8 4-22zM42 36l8 24-10-6-6 8-4-22z" class="sk1 skdk"/><circle cx="32" cy="24" r="19" class="sk1"/><circle cx="32" cy="24" r="12" class="skwh"/><path d="M32 16l2.4 5 5.4.7-4 3.8 1 5.4-4.8-2.6-4.8 2.6 1-5.4-4-3.8 5.4-.7z" class="sk3"/>',
  diamond: '<path d="M16 10h32l12 16-28 30L4 26z" class="sk1"/><path d="M4 26h56M16 10l8 16 8 30 8-30 8-16M24 26l8-16 8 16" class="skl skt skws"/>',
  envelope: '<rect x="6" y="14" width="52" height="38" rx="4" class="skwh sko"/><path d="M6 18l26 20 26-20" class="skl"/><path d="M32 34c-4-6-11-2-8 4 2 3 5 5 8 7 3-2 6-4 8-7 3-6-4-10-8-4z" class="sk2"/>',
  globe: '<circle cx="32" cy="32" r="25" class="sk1"/><path d="M16 20c6-2 10 0 12 4s-2 8-6 8-2 6-6 6-6-6-4-12zM38 14c6 0 12 4 14 10-4 2-8 0-10 4s2 8-2 10-8-4-6-10-2-8 4-14zM30 46c4-2 8 0 8 4s-4 6-8 6z" class="sk0"/>',
  anchor: '<circle cx="32" cy="12" r="6" class="skl sk1s"/><path d="M32 18v38M20 26h24M8 40c2 10 12 16 24 16s22-6 24-16" class="skl sk1s"/><path d="M4 44l4-8 6 6zM60 44l-4-8-6 6z" class="sk1"/>',
  plant: '<path d="M32 37V18" class="skl sk0s"/><path d="M32 27c-12 0-16-8-16-14 10 0 16 4 16 14zM32 23c10 0 14-7 14-13-9 0-14 4-14 13z" class="sk0"/><path d="M18 41h28l-4 17H22z" class="skc"/><rect x="15" y="36" width="34" height="7" rx="2" class="skc skdk"/>',
};
const STK_NAME = { cake: 'Cake', balloons: 'Balloons', gift: 'Gift', partyhat: 'Party hat', star: 'Star', heart: 'Heart', trophy: 'Trophy', flowers: 'Flowers', thumbs: 'Thumbs up', sun: 'Sunshine',
  popper: 'Party popper', icecream: 'Ice cream', cookie: 'Cookie', gradcap: 'Graduation cap', house: 'New home', plane: 'Paper plane', bottle: 'Baby bottle', bandage: 'Bandage', snowman: 'Snowman', tree: 'Holiday tree', moon: 'Moon', lightbulb: 'Bright idea', cat: 'Cat', dog: 'Dog',
  dove: 'Dove', candle: 'Candle', lily: 'Lily',
  balloon: 'Balloon', rose: 'Rose', tulip: 'Tulip', sunflower: 'Sunflower', butterfly: 'Butterfly', bee: 'Bee', bird: 'Bird', owl: 'Owl', bunny: 'Bunny', bear: 'Bear', penguin: 'Penguin', fish: 'Fish', whale: 'Whale', turtle: 'Turtle', paw: 'Paw print', cloud: 'Cloud', umbrella: 'Umbrella', snowflake: 'Snowflake', leaf: 'Leaf', feather: 'Feather', clover: 'Clover', mushroom: 'Mushroom', cactus: 'Cactus', sunrise: 'Sunrise', mountain: 'Mountain', fire: 'Campfire', apple: 'Apple', cherry: 'Cherries', lemon: 'Lemon', watermelon: 'Watermelon', burger: 'Burger', taco: 'Taco', popcorn: 'Popcorn', candy: 'Candy', lollipop: 'Lollipop', toast: 'Cheers', teacup: 'Cup of tea', pumpkin: 'Pumpkin', egg: 'Painted egg', book: 'Book', pencil: 'Pencil', headset: 'Headset', laptop: 'Laptop', clock: 'Clock', key: 'Key', camera: 'Camera', guitar: 'Guitar', soccer: 'Soccer ball', bell: 'Bell', ribbon: 'Award ribbon', diamond: 'Gem', envelope: 'Letter', globe: 'Globe', anchor: 'Anchor',
  cupcake: 'Cupcake', rocket: 'Rocket', coffee: 'Coffee', pizza: 'Pizza', music: 'Music', crown: 'Crown', rainbow: 'Rainbow', medal: 'Medal', smiley: 'Smiley', sparkles: 'Sparkles', donut: 'Donut', plant: 'Plant' };
const sticker = (k, cls) => (STK[k] ? '<svg class="stk' + (cls ? ' ' + cls : '') + '" viewBox="0 0 64 64" aria-hidden="true">' + STK[k] + '</svg>' : '');
const SIDE_ART = { spring: ['tulip', 'butterfly'], garden: ['sunflower', 'bee'], autumn: ['pumpkin', 'leaf'], pets: ['cat', 'dog'], coffeebreak: ['coffee', 'donut'], winner: ['trophy', 'medal'], music: ['music', 'guitar'], travel: ['plane', 'globe'], grad: ['gradcap', 'book'], crew: ['headset', 'laptop'], candlelight: ['candle', 'candle'], doves: ['dove', 'lily'], remembrance: ['candle', 'dove'], galaxy: [null, 'moon'] };   // a cover that is two stickers, one each side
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
  const sides = SIDE_ART[kind] ? (SIDE_ART[kind][0] ? '<span class="cdside l">' + sticker(SIDE_ART[kind][0]) + '</span>' : '') + '<span class="cdside r">' + sticker(SIDE_ART[kind][1]) + '</span>' : '';
  const whole = (k) => STK[k];   // a whole sticker, for scattering small copies
  const scatter = (k, n, lo, hi) => svg(Array.from({ length: n }, () => { const [x, y] = spot(), sc = lo + rnd() * (hi - lo), r = rnd() * 50 - 25;
    return '<g transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ') rotate(' + r.toFixed(0) + ') scale(' + sc.toFixed(2) + ') translate(-32 -32)" opacity="' + (0.5 + rnd() * 0.45).toFixed(2) + '">' + whole(k) + '</g>'; }).join(''));
  const big = wide || tall;
  if (kind === 'galaxy') return svg(Array.from({ length: big ? 110 : 44 }, () => { const [x, y] = spot(); return '<circle cx="' + x.toFixed(0) + '" cy="' + y.toFixed(0) + '" r="' + (0.5 + rnd() * 1.6).toFixed(1) + '" class="cdtwinkle"/>'; }).join('')) + sides;
  if (kind === 'aurora') return svg(Array.from({ length: big ? 30 : 12 }, () => { const [x, y] = spot(); return '<circle cx="' + x.toFixed(0) + '" cy="' + (y * 0.5).toFixed(0) + '" r="' + (0.6 + rnd() * 1.1).toFixed(1) + '" class="cdtwinkle"/>'; }).join(''));
  if (kind === 'bokeh') return svg(Array.from({ length: big ? 22 : 10 }, (_, i) => { const [x, y] = spot(); return '<circle cx="' + x.toFixed(0) + '" cy="' + y.toFixed(0) + '" r="' + (8 + rnd() * (big ? 26 : 14)).toFixed(0) + '" class="cdbok b' + (i % 3) + '"/>'; }).join(''));
  if (kind === 'zigzag') return svg(Array.from({ length: Math.ceil(H / 22) + 1 }, (_, i) => { let d = 'M-10 ' + (i * 22 + 6); for (let x = -10; x < W + 30; x += 30) d += ' l15 -10 l15 10'; return '<path d="' + d + '" class="cdwave ' + ['sk1s', 'sk3s', 'sk2s', 'sk0s'][i % 4] + '"/>'; }).join(''));
  if (kind === 'geo') return svg(Array.from({ length: big ? 34 : 14 }, (_, i) => { const [x, y] = spot(), sz = 8 + rnd() * 12, r = rnd() * 360;
    return '<path d="M0 ' + (-sz).toFixed(0) + 'L' + (sz * 0.87).toFixed(0) + ' ' + (sz / 2).toFixed(0) + 'L' + (-sz * 0.87).toFixed(0) + ' ' + (sz / 2).toFixed(0) + 'z" class="' + cls[i % 4] + '" opacity=".5" transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ') rotate(' + r.toFixed(0) + ')"/>'; }).join(''));
  if (kind === 'mountains' || kind === 'beach' || kind === 'sunrise') { const sunY = kind === 'sunrise' ? H + (big ? 20 : 12) : H * 0.34, sunX = kind === 'sunrise' ? W / 2 : W * 0.8, sunR = kind === 'sunrise' ? (big ? 80 : 42) : (big ? 22 : 11);
    const ridge = (y0, amp, step, c) => { let d = 'M-20 ' + (H + 10) + 'V' + y0; for (let x = -20; x < W + step * 2; x += step * 2) d += ' l' + step + ' ' + (-amp) + ' l' + step + ' ' + amp; return '<path d="' + d + 'V' + (H + 10) + 'z" class="' + c + '"/>'; };
    const swell = (y0, c) => { let d = 'M-20 ' + (H + 10) + 'V' + y0; for (let x = -20; x < W + 80; x += 80) d += ' q20 -8 40 0 t40 0'; return '<path d="' + d + 'V' + (H + 10) + 'z" class="' + c + '"/>'; };
    return svg('<circle cx="' + sunX.toFixed(0) + '" cy="' + sunY.toFixed(0) + '" r="' + sunR + '" class="cdsun"/>' +
      (kind === 'mountains' ? ridge(H - (big ? 46 : 26), big ? 44 : 26, big ? 70 : 42, 'cdhill h1') + ridge(H - (big ? 14 : 8), big ? 30 : 18, big ? 46 : 28, 'cdhill') : kind === 'beach' ? swell(H - (big ? 44 : 26), 'cdsea') + swell(H - (big ? 22 : 12), 'cdsand') : '')); }
  // somber covers, for a loss: rain, mist over hills, the moon on still water, an evening sky, feathers
  if (kind === 'rain') return svg(Array.from({ length: big ? 70 : 30 }, () => { const [x, y] = spot(), l = 8 + rnd() * 10; return '<path d="M' + x.toFixed(0) + ' ' + y.toFixed(0) + 'l-' + (l * 0.3).toFixed(1) + ' ' + l.toFixed(1) + '" class="cdrain"/>'; }).join(''));
  if (kind === 'mist') { const swell = (y0, a, c) => { let d = 'M-20 ' + (H + 10) + 'V' + y0; for (let x = -20; x < W + 160; x += 160) d += ' q40 ' + (-a) + ' 80 0 t80 0'; return '<path d="' + d + 'V' + (H + 10) + 'z" class="' + c + '"/>'; };
    return svg(swell(H * 0.42, big ? 26 : 14, 'cdmist m0') + swell(H * 0.6, big ? 20 : 11, 'cdmist m1') + swell(H * 0.8, big ? 14 : 8, 'cdmist m2')); }
  if (kind === 'stillwater') { const cx = W * (tall ? 0.5 : 0.76), hy = H * (tall ? 0.7 : 0.62), r = big ? 20 : 11;
    return svg('<circle cx="' + cx.toFixed(0) + '" cy="' + (hy - r * 1.9).toFixed(0) + '" r="' + r + '" class="cdmoon"/><path d="M-10 ' + hy.toFixed(0) + 'H' + (W + 10) + '" class="cdshore"/>' +
      [0, 1, 2, 3].map((i) => { const w = r * (1.5 - i * 0.3), y = hy + 7 + i * (big ? 9 : 6); return '<path d="M' + (cx - w).toFixed(0) + ' ' + y.toFixed(0) + 'h' + (w * 2).toFixed(0) + '" class="cdglint"/>'; }).join('')); }
  if (kind === 'evening') return svg(Array.from({ length: big ? 14 : 6 }, () => { const [x, y] = spot(); return '<circle cx="' + x.toFixed(0) + '" cy="' + (y * 0.45).toFixed(0) + '" r="' + (0.6 + rnd() * 1).toFixed(1) + '" class="cdtwinkle"/>'; }).join(''));
  if (kind === 'feathers') return scatter('feather', big ? 9 : 4, 0.45, 0.85);
  if (kind === 'clouds') return scatter('cloud', big ? 12 : 6, 0.5, 1.1);
  if (kind === 'paws') return scatter('paw', big ? 22 : 10, 0.25, 0.5);
  if (sides) return sides;
  if (kind === 'lilies') return '<span class="cdside l">' + sticker('lily') + '</span><span class="cdside r">' + sticker('lily') + '</span>';
  if (kind === 'dusk') return svg(Array.from({ length: (wide || tall) ? 16 : 8 }, () => { const [x, y] = spot(); return '<circle cx="' + x.toFixed(0) + '" cy="' + (y * 0.6).toFixed(0) + '" r="' + (0.7 + rnd() * 1.2).toFixed(1) + '" class="cdtwinkle"/>'; }).join('') +
    [0, 1].map((i) => { const y = H - 8 - i * 16; let d = 'M-20 ' + (H + 10) + 'V' + y; for (let x = -20; x < W + 80; x += 80) d += ' q20 ' + (-10 - i * 6) + ' 40 0 t40 0'; return '<path d="' + d + 'V' + (H + 10) + 'z" class="cdhill h' + i + '"/>'; }).reverse().join(''));
  if (kind === 'cake') return '<span class="cdside l">' + sticker('cake') + '</span><span class="cdside r">' + sticker('partyhat') + '</span>';
  return '';
}
const coverHtml = (c, tag, sub) => '<header class="cdcover cv-' + esc(c.cover) + '">' + coverArt(c.cover, c.id, true) + '<div class="cdctext"><' + tag + '>' + esc(c.title) + '</' + tag + '>' + (sub ? '<p>' + sub + '</p>' : '') + '</div></header>';

// ---------- the opening effect: one that suits the occasion (confetti, balloons, hearts, petals, snow, sparkles) ----------
const EFFECTS = { confetti: 'Confetti', balloons: 'Balloons', hearts: 'Hearts', petals: 'Petals', snow: 'Snow', sparkles: 'Sparkles', stars: 'Falling stars', fireworks: 'Fireworks', streamers: 'Streamers', bubbles: 'Bubbles', leaves: 'Falling leaves', fireflies: 'Fireflies', glow: 'Soft glow', none: 'None' };
const EFFECT_FOR = { birthday: 'confetti', anniversary: 'confetti', congrats: 'confetti', welcome: 'confetti', farewell: 'balloons', retirement: 'balloons', thanks: 'hearts', newbaby: 'hearts', getwell: 'petals', holiday: 'snow', sympathy: 'none', custom: 'sparkles' };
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
  else if (kind === 'stars') { life = 6200; html = Array.from({ length: 34 }, (_, i) => '<span class="cfst cf' + [2, 2, 0, 4][i % 4] + '" style="left:' + pct() + ';animation-delay:' + sec(0, 1.8) + ';animation-duration:' + sec(2.6, 4.2) + ';--r:' + Math.round(R() * 540 - 270) + 'deg;--x:' + px(90) + ';--s:' + (0.5 + R() * 0.8).toFixed(2) + '">' + svg(shapeOf('star')) + '</span>').join(''); }
  else if (kind === 'fireworks') { life = 5200; const rays = Array.from({ length: 14 }, (_, k) => { const a = (k / 14) * Math.PI * 2; return 'M' + (32 + Math.cos(a) * 9).toFixed(1) + ' ' + (32 + Math.sin(a) * 9).toFixed(1) + 'L' + (32 + Math.cos(a) * 29).toFixed(1) + ' ' + (32 + Math.sin(a) * 29).toFixed(1); }).join('');
    html = Array.from({ length: 12 }, (_, i) => '<span class="cfw cf' + (i % 5) + '" style="left:' + (4 + R() * 78).toFixed(1) + '%;top:' + (4 + R() * 56).toFixed(1) + '%;animation-delay:' + (i * 0.28 + R() * 0.2).toFixed(2) + 's;--s:' + (0.7 + R() * 0.9).toFixed(2) + '">' + svg('<path d="' + rays + '"/>') + '</span>').join(''); }
  else if (kind === 'streamers') { life = 5600; html = Array.from({ length: 46 }, (_, i) => '<i class="cfr cf' + (i % 5) + '" style="left:' + pct() + ';height:' + Math.round(40 + R() * 70) + 'px;animation-delay:' + sec(0, 1.2) + ';animation-duration:' + sec(2.4, 4) + ';--r:' + Math.round(R() * 120 - 60) + 'deg;--x:' + px(60) + '"></i>').join(''); }
  else if (kind === 'bubbles') { life = 7400; html = Array.from({ length: 30 }, () => { const d = Math.round(18 + R() * 46); return '<i class="cfu" style="left:' + pct() + ';width:' + d + 'px;height:' + d + 'px;animation-delay:' + sec(0, 2.2) + ';animation-duration:' + sec(3.6, 5.2) + ';--x:' + px(60) + ';--s:1"></i>'; }).join(''); }
  else if (kind === 'leaves') { life = 8200; html = Array.from({ length: 34 }, (_, i) => '<i class="cfl cl' + (i % 3) + '" style="left:' + pct() + ';animation-delay:' + sec(0, 2) + ';animation-duration:' + sec(4.5, 6.2) + ';--r:' + Math.round(R() * 540 - 270) + 'deg;--x:' + px(150) + '"></i>').join(''); }
  else if (kind === 'fireflies') { life = 8400; html = Array.from({ length: 30 }, () => '<i class="cff" style="left:' + (4 + R() * 92).toFixed(1) + '%;top:' + (10 + R() * 78).toFixed(1) + '%;animation-delay:' + sec(0, 3) + ';animation-duration:' + sec(3.6, 5.2) + ';--x:' + px(70) + ';--y:' + px(50) + '"></i>').join(''); }
  else if (kind === 'glow') { life = 5200; html = '<i class="cfg"></i>'; }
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
  shell('cards', '<header class="between cdhead"><h1>Bulletin' + helpLink('cards') + '</h1><div class="row">' + (d.canStart ? '<button class="btn" data-act="cardBdays">' + ic('cake') + ' Birthdays</button><button class="btn primary" data-act="cardStart">' + ic('gift') + ' Start a card</button>' : '') + '</div></header>' + bullTabs('cards') + html);
  paintBadges();
}

// ---------- one card: a folded card to open and flip through (or every note on one page) ----------
const occSticker = (o) => ({ birthday: 'cake', farewell: 'balloons', thanks: 'heart', getwell: 'flowers', anniversary: 'trophy', congrats: 'medal', welcome: 'sparkles', newbaby: 'heart', retirement: 'sun', holiday: 'gift', sympathy: 'dove' }[o] || 'sparkles');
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
  if (pages.length % 2) pages.push('<div class="cdpin cdpend">' + sticker(c.occasion === 'sympathy' ? 'heart' : 'sparkles', 'huge') + '<p>' + (c.isRecipient ? 'With love from your crew.' : 'That’s everyone so far.') + '</p></div>');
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
    '<form data-form="cardSign" class="cdform"><label class="f">Your note<textarea name="body" rows="4" maxlength="500" placeholder="' + (c.occasion === 'sympathy' ? 'Thinking of you and your family…' : c.occasion === 'birthday' ? 'Happy birthday! Thanks for always…' : 'A few words for ' + esc(first(c.recipient.name)) + '…') + '">' + esc(s.body || '') + '</textarea></label>' +
    '<div class="f"><span class="cdlab">Add a sticker</span><div class="cdstk" id="cdStk">' + (c.occasion === 'sympathy' ? GENTLE : Object.keys(STK)).map((k) => '<button type="button" class="cdstkb' + (C.sticker === k ? ' on' : '') + '" data-act="cardStk" data-k="' + k + '" aria-pressed="' + (C.sticker === k) + '" title="' + STK_NAME[k] + '" aria-label="' + STK_NAME[k] + '">' + sticker(k) + '</button>').join('') + '</div></div>' +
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
CHANGE.cardCoverTouch = (el) => { const b = el.closest('.cdcovers'); if (b) b.dataset.touched = '1'; };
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
    '<div class="cdtwo"><label class="f">Opens on<input type="date" name="deliverOn" min="' + tomorrow() + '" required></label><label class="f"><span id="cdTitleLab">Title (optional)</span><input name="title" maxlength="80" placeholder="Happy birthday, Jake!"></label></div><p class="muted cdhint" id="cdHint"></p><p class="banner info" id="cdCare" hidden></p>' +
    '<div class="f"><span class="cdlab">Cover</span>' + coverPick('confetti').replace('<div class="cdcovers">', '<div class="cdcovers" data-change="cardCoverTouch">') + '</div>' + fxPick(EFFECT_FOR[occ] || 'confetti') + '<div class="err"></div><div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Start the card</button></div></form>', true);
  fillWho();
};
const DEF = { birthday: 'Happy birthday, {n}!', anniversary: 'Happy work anniversary, {n}!', farewell: 'We’ll miss you, {n}!', thanks: 'Thank you, {n}!', getwell: 'Get well soon, {n}!',
  congrats: 'Congratulations, {n}!', welcome: 'Welcome to the team, {n}!', newbaby: 'Congratulations on the new baby, {n}!', retirement: 'Happy retirement, {n}!', holiday: 'Happy holidays, {n}!', sympathy: 'Thinking of you, {n}', custom: 'Congrats on the promotion, {n}!' };
function fillWho() {
  const f = $('form[data-form=cardStart]'); if (!f) return; const p = (C.people || []).find((x) => x.id === +f.recipientId.value), occ = f.occasion.value;
  f.title.placeholder = DEF[occ].replace('{n}', p ? first(p.name) : 'Jake');
  if (!f.effect.dataset.touched) f.effect.value = EFFECT_FOR[occ] || 'confetti';   // the effect follows the occasion until someone picks one
  // a sympathy card starts on a quiet cover (and goes back to confetti when the occasion changes), until someone picks one
  const quiet = occ === 'sympathy', cv = f.querySelector('.cdcovers');
  if (!cv.dataset.touched) { const want = quiet ? 'lilies' : 'confetti', r = [...f.cover].find((x) => x.value === want); if (r && (quiet || QUIET_COVERS.includes(f.cover.value))) { r.checked = true; cv.scrollTop = Math.max(0, r.closest('label').offsetTop - cv.offsetTop - 4); } }
  const care = $('#cdCare'); if (care) { care.hidden = !quiet; if (quiet) care.textContent = 'Everyone in ' + (p ? first(p.name) + '’s' : 'their') + ' department is invited to sign, so they’ll all know. Check that ' + (p ? first(p.name) : 'they') + ' would be comfortable with that first.'; }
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
  return '<a class="cdgot" href="#/cards/' + x.id + '">' + sticker({ birthday: 'cake', farewell: 'balloons', thanks: 'heart', getwell: 'flowers', anniversary: 'trophy', congrats: 'medal', welcome: 'sparkles', newbaby: 'heart', retirement: 'sun', holiday: 'gift', sympathy: 'dove' }[x.occasion] || 'sparkles') +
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
