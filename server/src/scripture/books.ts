/**
 * Canonical Bible book metadata with Arabic Van Dyke (فان دايك) names.
 * English names + abbreviations are used to detect references in the speaker's
 * transcript; `refAr` is the book name used when writing Arabic references.
 *
 * Tuple: [id, englishName, arabicName, abbreviations[], extraSpokenAliases[], refArabicName?]
 */
type BookRow = readonly [
  id: string,
  name: string,
  ar: string,
  abbrevs: readonly string[],
  spoken?: readonly string[],
  refAr?: string,
];

const ROWS: readonly BookRow[] = [
  ['gen', 'Genesis', 'التكوين', ['Gen', '1. Mose', '1 Mose', 'Genèse'], []],
  ['exo', 'Exodus', 'الخروج', ['Exod', 'Ex', '2. Mose', '2 Mose', 'Exode']],
  ['lev', 'Leviticus', 'اللاويين', ['Lev', '3. Mose', '3 Mose', 'Lévitique']],
  ['num', 'Numbers', 'العدد', ['Num', '4. Mose', '4 Mose', 'Nombres']],
  ['deu', 'Deuteronomy', 'التثنية', ['Deut', '5. Mose', '5 Mose', 'Deutéronome']],
  ['jos', 'Joshua', 'يشوع', ['Josh']],
  ['jdg', 'Judges', 'القضاة', ['Judg']],
  ['rut', 'Ruth', 'راعوث', []],
  ['1sa', '1 Samuel', 'صموئيل الأول', ['1 Sam'], ['First Samuel', 'I Samuel', '1st Samuel']],
  ['2sa', '2 Samuel', 'صموئيل الثاني', ['2 Sam'], ['Second Samuel', 'II Samuel', '2nd Samuel']],
  ['1ki', '1 Kings', 'الملوك الأول', ['1 Kgs', '1 King'], ['First Kings', 'I Kings', '1st Kings']],
  ['2ki', '2 Kings', 'الملوك الثاني', ['2 Kgs', '2 King'], ['Second Kings', 'II Kings', '2nd Kings']],
  ['1ch', '1 Chronicles', 'أخبار الأيام الأول', ['1 Chr', '1 Chron'], ['First Chronicles', 'I Chronicles']],
  ['2ch', '2 Chronicles', 'أخبار الأيام الثاني', ['2 Chr', '2 Chron'], ['Second Chronicles', 'II Chronicles']],
  ['ezr', 'Ezra', 'عزرا', []],
  ['neh', 'Nehemiah', 'نحميا', ['Neh']],
  ['est', 'Esther', 'أستير', ['Esth']],
  ['job', 'Job', 'أيوب', []],
  ['psa', 'Psalms', 'المزامير', ['Ps', 'Psalm', 'Pss', 'Psalm', 'Psaumes'], [], 'مزمور'],
  ['pro', 'Proverbs', 'الأمثال', ['Prov', 'Sprüche', 'Proverbes']],
  ['ecc', 'Ecclesiastes', 'الجامعة', ['Eccl', 'Prediger', 'Ecclésiaste']],
  ['sng', 'Song of Solomon', 'نشيد الأناشيد', ['Song of Songs', 'Canticles', 'Song', 'Hoheslied', 'Cantique des cantiques']],
  ['isa', 'Isaiah', 'إشعياء', ['Isa', 'Jesaja', 'Ésaïe', 'Esaïe']],
  ['jer', 'Jeremiah', 'إرميا', ['Jer', 'Jeremia', 'Jérémie']],
  ['lam', 'Lamentations', 'مراثي إرميا', ['Lam', 'Klagelieder', 'Lamentations']],
  ['ezk', 'Ezekiel', 'حزقيال', ['Ezek', 'Hesekiel', 'Ézéchiel']],
  ['dan', 'Daniel', 'دانيال', ['Dan', 'Daniel']],
  ['hos', 'Hosea', 'هوشع', ['Hos', 'Hosea', 'Osée']],
  ['jol', 'Joel', 'يوئيل', ['Joel', 'Joël']],
  ['amo', 'Amos', 'عاموس', ['Amos', 'Amos']],
  ['oba', 'Obadiah', 'عوبديا', ['Obad']],
  ['jon', 'Jonah', 'يونان', []],
  ['mic', 'Micah', 'ميخا', ['Mic']],
  ['nam', 'Nahum', 'ناحوم', ['Nah']],
  ['hab', 'Habakkuk', 'حبقوق', ['Hab']],
  ['zep', 'Zephaniah', 'صفنيا', ['Zeph']],
  ['hag', 'Haggai', 'حجي', ['Hag']],
  ['zec', 'Zechariah', 'زكريا', ['Zech']],
  ['mal', 'Malachi', 'ملاخي', ['Mal', 'Maleachi', 'Malachie']],
  ['mat', 'Matthew', 'متى', ['Matt', 'Matthäus', 'Matthieu']],
  ['mrk', 'Mark', 'مرقس', ['Mk', 'Markus', 'Marc']],
  ['luk', 'Luke', 'لوقا', ['Lk', 'Lukas', 'Luc']],
  ['jhn', 'John', 'يوحنا', ['Jn', 'Johannes', 'Jean'], [], 'يوحنا'],
  ['act', 'Acts', 'أعمال الرسل', ['Acts of the Apostles', 'Apostelgeschichte', 'Actes des Apôtres']],
  ['rom', 'Romans', 'رومية', ['Rom', 'Römer', 'Romains']],
  ['1co', '1 Corinthians', 'كورنثوس الأولى', ['1 Cor', '1. Korinther', '1 Korinther', '1 Corinthiens'], ['First Corinthians', 'I Corinthians', '1st Corinthians']],
  ['2co', '2 Corinthians', 'كورنثوس الثانية', ['2 Cor', '2. Korinther', '2 Korinther', '2 Corinthiens'], ['Second Corinthians', 'II Corinthians', '2nd Corinthians']],
  ['gal', 'Galatians', 'غلاطية', ['Gal', 'Galater', 'Galates']],
  ['eph', 'Ephesians', 'أفسس', ['Eph', 'Epheser', 'Éphésiens', 'Ephesiens']],
  ['php', 'Philippians', 'فيلبي', ['Phil', 'Philipper', 'Philippiens']],
  ['col', 'Colossians', 'كولوسي', ['Col', 'Kolosser', 'Colossiens']],
  ['1th', '1 Thessalonians', 'تسالونيكي الأولى', ['1 Thess', '1 Thes', '1. Thessalonicher', '1 Thessalonicher', '1 Thessaloniciens'], ['First Thessalonians', 'I Thessalonians']],
  ['2th', '2 Thessalonians', 'تسالونيكي الثانية', ['2 Thess', '2 Thes', '2. Thessalonicher', '2 Thessalonicher', '2 Thessaloniciens'], ['Second Thessalonians', 'II Thessalonians']],
  ['1ti', '1 Timothy', 'تيموثاوس الأولى', ['1 Tim', '1. Timotheus', '1 Timotheus', '1 Timothée'], ['First Timothy', 'I Timothy']],
  ['2ti', '2 Timothy', 'تيموثاوس الثانية', ['2 Tim', '2. Timotheus', '2 Timotheus', '2 Timothée'], ['Second Timothy', 'II Timothy']],
  ['tit', 'Titus', 'تيطس', ['Tite']],
  ['phm', 'Philemon', 'فليمون', ['Philem', 'Philemon', 'Philémon']],
  ['heb', 'Hebrews', 'العبرانيين', ['Heb', 'Hebräer', 'Hébreux', 'Hebreux']],
  ['jas', 'James', 'يعقوب', ['Jas', 'Jakobus', 'Jacques']],
  ['1pe', '1 Peter', 'بطرس الأولى', ['1 Pet', '1. Petrus', '1 Petrus', '1 Pierre'], ['First Peter', 'I Peter']],
  ['2pe', '2 Peter', 'بطرس الثانية', ['2 Pet', '2. Petrus', '2 Petrus', '2 Pierre'], ['Second Peter', 'II Peter']],
  ['1jn', '1 John', 'يوحنا الأولى', ['1 Jn', '1. Johannes', '1 Johannes', '1 Jean'], ['First John', 'I John']],
  ['2jn', '2 John', 'يوحنا الثانية', ['2 Jn', '2. Johannes', '2 Johannes', '2 Jean'], ['Second John', 'II John']],
  ['3jn', '3 John', 'يوحنا الثالثة', ['3 Jn', '3. Johannes', '3 Johannes', '3 Jean'], ['Third John', 'III John']],
  ['jud', 'Jude', 'يهوذا', ['Judas', 'Jude']],
  ['rev', 'Revelation', 'الرؤيا', ['Rev', 'Revelation of John', 'Offenbarung', 'Apocalypse'], ['Revelations']],
];

export interface BibleBook {
  id: string;
  /** English canonical name, e.g. "1 Corinthians". */
  name: string;
  /** Arabic Van Dyke book name, e.g. "كورنثوس الأولى". */
  ar: string;
  /** Arabic name as used in a reference, e.g. "مزمور" for Psalms. */
  refAr: string;
  aliases: string[];
}

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
}

export const BIBLE_BOOKS: readonly BibleBook[] = ROWS.map(([id, name, ar, abbrevs, spoken, refAr]) => ({
  id,
  name,
  ar,
  refAr: refAr ?? ar,
  aliases: [name, ...abbrevs, ...(spoken ?? [])].map(normalizeKey),
}));

const ALIAS_TO_BOOK = new Map<string, BibleBook>();
for (const book of BIBLE_BOOKS) {
  for (const alias of book.aliases) {
    if (!ALIAS_TO_BOOK.has(alias)) ALIAS_TO_BOOK.set(alias, book);
  }
}

export function findBookByAlias(alias: string): BibleBook | undefined {
  return ALIAS_TO_BOOK.get(normalizeKey(alias));
}

export function findBookByName(name: string): BibleBook | undefined {
  const key = normalizeKey(name);
  return BIBLE_BOOKS.find(
    (b) => normalizeKey(b.name) === key || normalizeKey(b.id) === key || normalizeKey(b.ar) === name.trim(),
  );
}

/** Regex alternation of all aliases, longest first so "1 John" wins over "John". */
export const BOOK_ALTERNATION: string = [...ALIAS_TO_BOOK.keys()]
  .sort((a, b) => b.length - a.length)
  .map((alias) =>
    alias
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // Allow "1. Korinther" as well as "1 Korinther".
      .replace(/^([1-3]) /, '$1\\.?\\s+')
      .replace(/ /g, '\\s+'),
  )
  .join('|');
