export interface DemoPhrase {
  /** Source language of this line (one of the supported speaker languages). */
  language: 'ar' | 'en' | 'de' | 'he' | 'fr';
  /** What the mock STT "hears". */
  text: string;
  /** Mock Arabic translation — direct Scripture quotations use the Van Dyke (فان دايك) text. */
  ar: string;
  /** Mock translations for the other target languages (used when listeners pick them). */
  en?: string;
  de?: string;
  he?: string;
}

/**
 * Canned demo script used by the mock providers so the full pipeline
 * (captions, RTL, audio queue, reconnect) can be exercised without API keys.
 * It models a multilingual Bible teaching session (Arabic / EN / DE / HE / FR →
 * Arabic by default, plus Arabic → EN/DE/HE for listeners who pick another
 * language) with Van Dyke quotations.
 */
export const DEMO_PHRASES: readonly DemoPhrase[] = [
  {
    language: 'en',
    text: 'Good evening, and welcome to our Bible study tonight.',
    ar: 'مساء الخير، وأهلًا بكم في درسنا للكتاب المقدس هذه الليلة.',
  },
  {
    language: 'en',
    text: 'Please turn with me to the Gospel of John, chapter three, verse sixteen.',
    ar: 'افتحوا معي إنجيل يوحنا، الإصحاح الثالث، الآية السادسة عشرة.',
  },
  {
    language: 'en',
    text: 'For God so loved the world that He gave His only begotten Son, that whoever believes in Him should not perish but have everlasting life.',
    ar: 'لأنه هكذا أحب الله العالم حتى بذل ابنه الوحيد، لكي لا يهلك كل من يؤمن به، بل تكون له الحياة الأبدية.',
  },
  {
    language: 'de',
    text: 'Denn also hat Gott die Welt geliebt, dass er seinen eingeborenen Sohn gab.',
    ar: 'لأنه هكذا أحب الله العالم حتى بذل ابنه الوحيد، لكي لا يهلك كل من يؤمن به، بل تكون له الحياة الأبدية.',
  },
  {
    language: 'fr',
    text: 'Car Dieu a tant aimé le monde qu’il a donné son Fils unique.',
    ar: 'لأنه هكذا أحب الله العالم حتى بذل ابنه الوحيد، لكي لا يهلك كل من يؤمن به، بل تكون له الحياة الأبدية.',
  },
  {
    language: 'he',
    text: 'כִּי כֹּה אָהַב אֱלֹהִים אֶת־הָעוֹלָם עַד־כִּי נָתַן אֶת־בְּנוֹ יְחִידוֹ.',
    ar: 'لأنه هكذا أحب الله العالم حتى بذل ابنه الوحيد، لكي لا يهلك كل من يؤمن به، بل تكون له الحياة الأبدية.',
  },
  {
    language: 'en',
    text: 'The Lord is my shepherd; I shall not want.',
    ar: 'الرب راعي فلا يعوزني شيء.',
  },
  {
    language: 'fr',
    text: 'L’Éternel est mon berger : je ne manquerai de rien.',
    ar: 'الرب راعي فلا يعوزني شيء.',
  },
  {
    language: 'en',
    text: 'All have sinned and fall short of the glory of God.',
    ar: 'لأن الجميع أخطأوا وأعوزهم مجد الله.',
  },
  {
    language: 'de',
    text: 'Denn der Sünde Sold ist der Tod; aber die Gabe Gottes ist das ewige Leben in Christus Jesus.',
    ar: 'لأن أجرة الخطية هي موت، وأما هبة الله فهي حياة أبدية بالمسيح يسوع ربنا.',
  },
  {
    language: 'en',
    text: 'For by grace you have been saved through faith, and that not of yourselves; it is the gift of God.',
    ar: 'لأنكم بالنعمة مخلصون، بالإيمان، وذلك ليس منكم. هو عطية الله.',
  },
  {
    language: 'en',
    text: 'I am the way, the truth, and the life. No one comes to the Father except through Me.',
    ar: 'أنا هو الطريق والحق والحياة. ليس أحد يأتي إلى الآب إلا بي.',
  },
  {
    language: 'en',
    text: 'Come to Me, all you who labor and are heavy laden, and I will give you rest.',
    ar: 'تعالوا إلي يا جميع المتعبين والثقيلي الأحمال، وأنا أريحكم.',
  },
  {
    language: 'en',
    text: 'Let us go to the Lord in prayer.',
    ar: 'لنرفع قلوبنا إلى الرب في الصلاة.',
  },
  {
    language: 'ar',
    text: 'مساء الخير، وأهلًا بكم في درسنا للكتاب المقدس هذه الليلة.',
    ar: 'مساء الخير، وأهلًا بكم في درسنا للكتاب المقدس هذه الليلة.',
    en: 'Good evening, and welcome to our Bible study tonight.',
    de: 'Guten Abend, und willkommen zu unserem Bibelstudium heute Abend.',
    he: 'ערב טוב, וברוכים הבאים לשיעור המקרא שלנו הערב.',
  },
  {
    language: 'ar',
    text: 'لأنه هكذا أحب الله العالم حتى بذل ابنه الوحيد، لكي لا يهلك كل من يؤمن به، بل تكون له الحياة الأبدية.',
    ar: 'لأنه هكذا أحب الله العالم حتى بذل ابنه الوحيد، لكي لا يهلك كل من يؤمن به، بل تكون له الحياة الأبدية.',
    en: 'For God so loved the world that He gave His only begotten Son, that whoever believes in Him should not perish but have everlasting life.',
    de: 'Denn also hat Gott die Welt geliebt, dass er seinen eingeborenen Sohn gab, damit alle, die an ihn glauben, nicht verloren gehen, sondern das ewige Leben haben.',
    he: 'כי כה אהב אלהים את העולם עד כי נתן את בנו יחידו, למען כל המאמין בו לא יאבד כי אם יחיה חיי עולמים.',
  },
  {
    language: 'ar',
    text: 'الرب راعي فلا يعوزني شيء.',
    ar: 'الرب راعي فلا يعوزني شيء.',
    en: 'The Lord is my shepherd; I shall not want.',
    de: 'Der HERR ist mein Hirte; mir wird nichts mangeln.',
    he: 'יהוה רעי לא אחסר.',
  },
  {
    language: 'ar',
    text: 'لنرفع قلوبنا إلى الرب في الصلاة.',
    ar: 'لنرفع قلوبنا إلى الرب في الصلاة.',
    en: 'Let us go to the Lord in prayer.',
    de: 'Lasst uns unsere Herzen im Gebet zum Herrn erheben.',
    he: 'נשא לבבנו אל יהוה בתפילה.',
  },
];
