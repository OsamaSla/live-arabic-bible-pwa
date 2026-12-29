import {
  SOURCE_LANGS,
  TARGET_DIALECTS,
  TARGET_LANGS,
  type ListenerMode,
  type SourceLang,
  type TargetDialect,
  type TargetLang,
} from '@assembly/shared';
import { readStored, toArabicDigits, writeStored } from './format';

/** Languages the listener UI can be displayed in. */
export type UiLang = 'ar' | 'en' | 'de' | 'he';
export const UI_LANGS: readonly UiLang[] = ['ar', 'en', 'de', 'he'];
export const LS_UI_LANG = 'lat.listenerUiLang';

/**
 * Initial UI language: stored preference first, then the browser language when
 * it is one of the four supported languages, else Arabic.
 */
export function detectUiLang(): UiLang {
  const stored = readStored(LS_UI_LANG);
  if (stored && (UI_LANGS as readonly string[]).includes(stored)) return stored as UiLang;
  const nav = typeof navigator !== 'undefined' && typeof navigator.language === 'string' ? navigator.language : '';
  const prefix = nav.split('-')[0]?.toLowerCase() ?? '';
  if (prefix === 'ar' || prefix === 'en' || prefix === 'de' || prefix === 'he') return prefix;
  return 'ar';
}

export function persistUiLang(lang: UiLang): void {
  writeStored(LS_UI_LANG, lang);
}

export function uiLangDir(lang: UiLang): 'rtl' | 'ltr' {
  return lang === 'ar' || lang === 'he' ? 'rtl' : 'ltr';
}

export function uiLangOption(lang: string): { id: UiLang; nativeLabel: string } | undefined {
  const labels: Record<UiLang, string> = {
    ar: 'العربية',
    en: 'English',
    de: 'Deutsch',
    he: 'עברית',
  };
  return (UI_LANGS as readonly string[]).includes(lang)
    ? { id: lang as UiLang, nativeLabel: labels[lang as UiLang] }
    : undefined;
}

/** Replaces `{name}` placeholders in a localized template. */
export function tpl(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match,
  );
}

export function formatCount(value: number, uiLang: UiLang): string {
  return uiLang === 'ar' ? toArabicDigits(value) : String(value);
}

export interface ModeText {
  title: string;
  desc: string;
  short: string;
}

export interface ListenerStrings {
  uiLangLabel: string;
  pageTitle: string;
  brandName: string;
  brandSub: string;
  hostLink: string;

  joinTitle: string;
  joinLead: string;
  invalidCode: string;
  codeFormLabel: string;
  codeFormButton: string;
  codeFormError: string;
  noInstallHint: string;

  verifying: string;
  notFoundTitle: string;
  notFoundDefault: string;
  notFoundDetail: string;
  tryAnotherTitle: string;
  retryCurrent: string;

  endedTitleRoomFull: string;
  endedTitleNotFound: string;
  endedTitleAlreadyEnded: string;
  endedTitleDefault: string;
  endedHostTimeout: string;
  endedExpired: string;
  endedServerShutdown: string;
  endedRoomFull: string;
  endedNotFound: string;
  endedAlreadyEnded: string;
  endedLost: string;
  endedHostEnded: string;
  endedSessionCode: string;
  joinAnother: string;
  backHome: string;
  endedClosed: string;

  liveSessionEyebrow: string;
  sessionWithHost: string;
  liveSessionTitle: string;
  fromTo: string;
  listenersNow: string;
  demoMode: string;
  codeLabel: string;
  targetLangLabel: string;
  targetLangHint: string;
  targetDialectLabel: string;
  targetDialectHint: string;
  howFollow: string;
  modeSwitchHint: string;
  joinNow: string;
  audioUnlockHint: string;
  textOnlyHint: string;
  modeCardsAria: string;
  modeSegmentedAria: string;

  joining: string;
  live: string;
  hostOffline: string;
  joiningBanner: string;
  reconnectingTitle: string;
  reconnectingDetail: string;
  hostDisconnectedTitle: string;
  waitingHostSeconds: string;
  waitingHost: string;
  noticeTitle: string;
  dismiss: string;
  leave: string;
  captionsSectionAria: string;
  captionsToolbarTitle: string;
  fontGroupAria: string;
  fontSmallerAria: string;
  fontLargerAria: string;
  emptyJoining: string;
  emptyWaiting: string;
  emptyHintAudio: string;
  emptyHintText: string;
  audioOnlyNow: string;
  audioReady: string;
  audioOnlyHint: string;
  audioReadyHint: string;
  audioSectionAria: string;
  latestCaption: string;
  captionsAria: string;
  untranslatedChip: string;
  textOnlyChip: string;

  ttsUnsupported: string;
  modeSwitchDelayed: string;
  langSwitchDelayed: string;
  dialectSwitchDelayed: string;
  rateLimited: string;
  genericStreamError: string;
  errorNetwork: string;
  errorGeneric: string;
  sessionEndedDetail: string;
  sessionNotFoundDetail: string;
  sessionRejectedDetail: string;
}

export const MODE_TEXTS: Record<UiLang, Record<ListenerMode, ModeText>> = {
  ar: {
    audio_captions: {
      title: 'صوت + ترجمة نصية',
      desc: 'استمع للترجمة العربية وتابع النص في الوقت نفسه',
      short: 'صوت + نص',
    },
    audio_only: {
      title: 'صوت فقط',
      desc: 'استمع دون عرض النص — أوفر للبطارية والبيانات',
      short: 'صوت فقط',
    },
    captions_only: {
      title: 'نص فقط',
      desc: 'ترجمة مكتوبة فورية دون صوت — مناسب للأماكن الهادئة',
      short: 'نص فقط',
    },
  },
  en: {
    audio_captions: {
      title: 'Audio + captions',
      desc: 'Listen to the translation and follow the text at the same time',
      short: 'Audio + text',
    },
    audio_only: {
      title: 'Audio only',
      desc: 'Listen without text — saves battery and data',
      short: 'Audio only',
    },
    captions_only: {
      title: 'Text only',
      desc: 'Live written translation without sound — great for quiet places',
      short: 'Text only',
    },
  },
  de: {
    audio_captions: {
      title: 'Ton + Untertitel',
      desc: 'Höre die Übersetzung und lies den Text gleichzeitig mit',
      short: 'Ton + Text',
    },
    audio_only: {
      title: 'Nur Ton',
      desc: 'Nur zuhören ohne Text — spart Akku und Daten',
      short: 'Nur Ton',
    },
    captions_only: {
      title: 'Nur Text',
      desc: 'Live-Übersetzung zum Mitlesen ohne Ton — ideal für ruhige Orte',
      short: 'Nur Text',
    },
  },
  he: {
    audio_captions: {
      title: 'שמע + כיתוביות',
      desc: 'האזינו לתרגום ועקבו אחר הטקסט בו בזמן',
      short: 'שמע + טקסט',
    },
    audio_only: {
      title: 'שמע בלבד',
      desc: 'האזנה בלי טקסט — חוסך סוללה ונתונים',
      short: 'שמע בלבד',
    },
    captions_only: {
      title: 'טקסט בלבד',
      desc: 'תרגום כתוב בזמן אמת בלי קול — מתאים למקומות שקטים',
      short: 'טקסט בלבד',
    },
  },
};

const AR: ListenerStrings = {
  uiLangLabel: 'لغة الواجهة',
  pageTitle: 'ترجمة مباشرة — للمستمع',
  brandName: 'ترجمة مباشرة',
  brandSub: 'للمستمع',
  hostLink: 'أنا محاضر',

  joinTitle: 'انضم إلى جلسة ترجمة',
  joinLead: 'أدخل رمز الجلسة المكوّن من ستة أحرف، أو امسح رمز QR الذي يعرضه المحاضر على شاشته.',
  invalidCode: 'الرمز «{code}» غير صالح: الرمز يتكوّن من ٦ أحرف أو أرقام (بدون 0 أو 1 أو O أو I أو L).',
  codeFormLabel: 'أو أدخل رمز الجلسة',
  codeFormButton: 'انضم',
  codeFormError: 'رمز الجلسة ستة أحرف أو أرقام (بدون 0 أو 1 أو O أو I أو L).',
  noInstallHint: 'لا تحتاج إلى تثبيت أي تطبيق — يعمل من المتصفح مباشرة.',

  verifying: 'جارٍ التحقق من الجلسة…',
  notFoundTitle: 'تعذّر العثور على الجلسة',
  notFoundDefault: 'تحقّق من الرمز أو من اتصالك بالإنترنت.',
  notFoundDetail: 'لم نعثر على جلسة بهذا الرمز. تأكّد من الرمز أو اطلب من المحاضر رابط الدعوة.',
  tryAnotherTitle: 'جرّب رمزًا آخر',
  retryCurrent: 'إعادة المحاولة بالرمز الحالي ({code})',

  endedTitleRoomFull: 'الجلسة ممتلئة',
  endedTitleNotFound: 'لم نعثر على الجلسة',
  endedTitleAlreadyEnded: 'انتهت هذه الجلسة',
  endedTitleDefault: 'انتهت الجلسة',
  endedHostTimeout: 'انتهت الجلسة لانقطاع اتصال المحاضر مدة أطول من المهلة المسموحة.',
  endedExpired: 'انتهت المدة القصوى المحددة للجلسة.',
  endedServerShutdown: 'أُعيد تشغيل خادم البث فانتهت الجلسة.',
  endedRoomFull: 'بلغت الجلسة الحد الأقصى لعدد المستمعين. حاول بعد قليل.',
  endedNotFound: 'لم نعثر على جلسة بهذا الرمز. ربما انتهت أو أُعيد تشغيل الخادم.',
  endedAlreadyEnded: 'هذه الجلسة انتهت بالفعل. اطلب من المحاضر رمز جلسة جديدة.',
  endedLost: 'انقطع الاتصال بخادم البث ولم يعد بالإمكان متابعة الجلسة.',
  endedHostEnded: 'أنهى المحاضر الجلسة. شكرًا لمتابعتك.',
  endedSessionCode: 'رمز الجلسة:',
  joinAnother: 'الانضمام برمز آخر',
  backHome: 'العودة للرئيسية',
  endedClosed: 'أُغلقت الجلسة.',

  liveSessionEyebrow: 'جلسة مباشرة',
  sessionWithHost: 'جلسة {name}',
  liveSessionTitle: 'جلسة ترجمة مباشرة',
  fromTo: 'من {source} إلى {target}',
  listenersNow: '{n} مستمع الآن',
  demoMode: 'وضع تجريبي',
  codeLabel: 'رمز الجلسة:',
  targetLangLabel: 'لغة الترجمة',
  targetLangHint: 'اختر اللغة التي تريد قراءتها وسماعها. يمكنك تغييرها لاحقًا.',
  targetDialectLabel: 'اللهجة العربية',
  targetDialectHint: 'اختر أسلوب اللهجة العربية التي تريد قراءتها وسماعها. الفصحى هي الافتراضي.',
  howFollow: 'كيف تريد المتابعة؟',
  modeSwitchHint: 'يمكنك تبديل الوضع في أي وقت أثناء الجلسة.',
  joinNow: 'انضم الآن',
  audioUnlockHint: 'اضغط «انضم الآن» لتفعيل الصوت — استخدم السماعات إن أمكن.',
  textOnlyHint: 'وضع النص فقط لا يحتاج إلى إذن الصوت.',
  modeCardsAria: 'اختر طريقة المتابعة',
  modeSegmentedAria: 'وضع المتابعة',

  joining: 'جارٍ الانضمام…',
  live: 'مباشر',
  hostOffline: 'المحاضر غير متصل',
  joiningBanner: 'جارٍ الانضمام إلى الجلسة…',
  reconnectingTitle: 'انقطع الاتصال — جارٍ إعادة المحاولة',
  reconnectingDetail: 'سيُستأنف البث تلقائيًا بمجرد عودة الشبكة.',
  hostDisconnectedTitle: 'انقطع اتصال المحاضر مؤقتًا',
  waitingHostSeconds: 'ننتظر عودة المحاضر خلال {seconds} ثانية تقريبًا…',
  waitingHost: 'ننتظر عودة المحاضر…',
  noticeTitle: 'تنبيه',
  dismiss: 'إخفاء',
  leave: 'مغادرة',
  captionsSectionAria: 'الترجمة الفورية',
  captionsToolbarTitle: 'الترجمة المباشرة — {lang}',
  fontGroupAria: 'حجم خط الترجمة',
  fontSmallerAria: 'تصغير خط الترجمة',
  fontLargerAria: 'تكبير خط الترجمة',
  emptyJoining: 'جارٍ الاتصال بالجلسة…',
  emptyWaiting: 'بانتظار بدء الكلام…',
  emptyHintAudio: 'ستظهر الترجمة المكتوبة هنا، وستسمع الصوت بلغة {lang} في الوقت نفسه.',
  emptyHintText: 'ستظهر الترجمة المكتوبة هنا فور بدء المحاضر بالكلام.',
  audioOnlyNow: 'تستمع الآن إلى الترجمة الصوتية',
  audioReady: 'الترجمة الصوتية جاهزة',
  audioOnlyHint: 'الوضع الحالي «صوت فقط». بدّل إلى «صوت + نص» لرؤية الترجمة المكتوبة أيضًا.',
  audioReadyHint: 'بدّل إلى «صوت + نص» أو «نص فقط» لرؤية الترجمة المكتوبة.',
  audioSectionAria: 'البث الصوتي',
  latestCaption: 'أحدث الترجمة',
  captionsAria: 'الترجمة الفورية',
  untranslatedChip: 'النص الأصلي',
  textOnlyChip: 'نص فقط',

  ttsUnsupported: 'متصفحك لا يدعم تحويل النص إلى صوت؛ ستعمل الترجمة النصية فقط.',
  modeSwitchDelayed: 'سيتأخر تبديل الوضع حتى يعود الاتصال بالخادم.',
  langSwitchDelayed: 'سيتأخر تبديل اللغة حتى يعود الاتصال بالخادم.',
  dialectSwitchDelayed: 'سيتأخر تبديل اللهجة حتى يعود الاتصال بالخادم.',
  rateLimited: 'أُرسلت رسائل كثيرة في وقت قصير. انتظر لحظة ثم أعد المحاولة.',
  genericStreamError: 'حدث خطأ غير متوقع أثناء البث.',
  errorNetwork: 'تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت ثم أعد المحاولة.',
  errorGeneric: 'حدث خطأ غير متوقع. حاول مرة أخرى.',
  sessionEndedDetail: 'انتهت هذه الجلسة.',
  sessionNotFoundDetail: 'لم نعثر على هذه الجلسة. ربما انتهت.',
  sessionRejectedDetail: 'رفض الخادم الاتصال بهذه الجلسة. أعد المحاولة أو اطلب رمزًا جديدًا.',
};

const EN: ListenerStrings = {
  uiLangLabel: 'Interface language',
  pageTitle: 'Live Translation — Listener',
  brandName: 'Live Translation',
  brandSub: 'Listener',
  hostLink: "I'm a speaker",

  joinTitle: 'Join a translation session',
  joinLead: "Enter the 6-character session code, or scan the QR code shown on the speaker's screen.",
  invalidCode: 'The code "{code}" is not valid: codes have 6 letters or digits (no 0, 1, O, I or L).',
  codeFormLabel: 'Or enter the session code',
  codeFormButton: 'Join',
  codeFormError: 'Session codes are 6 letters or digits (no 0, 1, O, I or L).',
  noInstallHint: 'No app install needed — it works right in your browser.',

  verifying: 'Checking the session…',
  notFoundTitle: 'Session not found',
  notFoundDefault: 'Check the code or your internet connection.',
  notFoundDetail: "We couldn't find a session with this code. Check the code or ask the speaker for the invite link.",
  tryAnotherTitle: 'Try another code',
  retryCurrent: 'Retry with the current code ({code})',

  endedTitleRoomFull: 'Session is full',
  endedTitleNotFound: 'Session not found',
  endedTitleAlreadyEnded: 'This session has ended',
  endedTitleDefault: 'Session ended',
  endedHostTimeout: "The session ended because the speaker's connection was lost for longer than allowed.",
  endedExpired: 'The session reached its maximum duration.',
  endedServerShutdown: 'The streaming server restarted, so the session ended.',
  endedRoomFull: 'The session reached its maximum number of listeners. Try again shortly.',
  endedNotFound: "We couldn't find a session with this code. It may have ended or the server restarted.",
  endedAlreadyEnded: 'This session has already ended. Ask the speaker for a new session code.',
  endedLost: "The connection to the streaming server was lost, so the session can't continue.",
  endedHostEnded: 'The speaker ended the session. Thank you for listening.',
  endedSessionCode: 'Session code:',
  joinAnother: 'Join with another code',
  backHome: 'Back to home',
  endedClosed: 'The session was closed.',

  liveSessionEyebrow: 'Live session',
  sessionWithHost: "Session with {name}",
  liveSessionTitle: 'Live translation session',
  fromTo: 'From {source} to {target}',
  listenersNow: '{n} listening now',
  demoMode: 'Demo mode',
  codeLabel: 'Session code:',
  targetLangLabel: 'Translation language',
  targetLangHint: 'Choose the language you want to read and hear. You can change it later.',
  targetDialectLabel: 'Arabic dialect',
  targetDialectHint: 'Choose the Arabic dialect style you want to read and hear. Modern Standard Arabic is the default.',
  howFollow: 'How do you want to follow?',
  modeSwitchHint: 'You can switch modes at any time during the session.',
  joinNow: 'Join now',
  audioUnlockHint: 'Tap "Join now" to enable audio — headphones recommended.',
  textOnlyHint: "Text-only mode doesn't need audio permission.",
  modeCardsAria: 'Choose how to follow',
  modeSegmentedAria: 'Listening mode',

  joining: 'Joining…',
  live: 'Live',
  hostOffline: 'Speaker offline',
  joiningBanner: 'Joining the session…',
  reconnectingTitle: 'Connection lost — retrying',
  reconnectingDetail: 'The stream will resume automatically once the network is back.',
  hostDisconnectedTitle: "Speaker's connection dropped temporarily",
  waitingHostSeconds: 'Waiting for the speaker to return (about {seconds} s)…',
  waitingHost: 'Waiting for the speaker to return…',
  noticeTitle: 'Notice',
  dismiss: 'Dismiss',
  leave: 'Leave',
  captionsSectionAria: 'Live translation',
  captionsToolbarTitle: 'Live translation — {lang}',
  fontGroupAria: 'Caption font size',
  fontSmallerAria: 'Decrease caption font size',
  fontLargerAria: 'Increase caption font size',
  emptyJoining: 'Connecting to the session…',
  emptyWaiting: 'Waiting for the speaker to begin…',
  emptyHintAudio: "The translation will appear here and you'll hear it in {lang} at the same time.",
  emptyHintText: 'The written translation will appear here as soon as the speaker starts talking.',
  audioOnlyNow: "You're listening to the translated audio",
  audioReady: 'Translated audio is ready',
  audioOnlyHint: 'Current mode is Audio only. Switch to Audio + captions to see the written translation too.',
  audioReadyHint: 'Switch to Audio + captions or Text only to see the written translation.',
  audioSectionAria: 'Audio stream',
  latestCaption: 'Latest translation',
  captionsAria: 'Live translation',
  untranslatedChip: 'Original only',
  textOnlyChip: 'Text only',

  ttsUnsupported: "Your browser doesn't support text-to-speech; written translation will still work.",
  modeSwitchDelayed: 'The mode change will apply once the connection to the server returns.',
  langSwitchDelayed: 'The language change will apply once the connection to the server returns.',
  dialectSwitchDelayed: 'The dialect change will apply once the connection to the server returns.',
  rateLimited: 'Too many messages in a short time. Wait a moment and try again.',
  genericStreamError: 'An unexpected error occurred during the stream.',
  errorNetwork: "Couldn't reach the server. Check your internet connection and try again.",
  errorGeneric: 'Something went wrong. Please try again.',
  sessionEndedDetail: 'This session has ended.',
  sessionNotFoundDetail: "We couldn't find this session. It may have ended.",
  sessionRejectedDetail: 'The server rejected the connection to this session. Try again or ask for a new code.',
};

const DE: ListenerStrings = {
  uiLangLabel: 'Sprache der Oberfläche',
  pageTitle: 'Live-Übersetzung — Zuhörer',
  brandName: 'Live-Übersetzung',
  brandSub: 'Für Zuhörer',
  hostLink: 'Ich bin Referent',

  joinTitle: 'Einer Übersetzungssitzung beitreten',
  joinLead: 'Gib den 6-stelligen Sitzungscode ein oder scanne den QR-Code auf dem Bildschirm des Referenten.',
  invalidCode: 'Der Code „{code}“ ist ungültig: Codes bestehen aus 6 Buchstaben oder Ziffern (ohne 0, 1, O, I oder L).',
  codeFormLabel: 'Oder Sitzungscode eingeben',
  codeFormButton: 'Beitreten',
  codeFormError: 'Sitzungscodes bestehen aus 6 Buchstaben oder Ziffern (ohne 0, 1, O, I oder L).',
  noInstallHint: 'Keine App-Installation nötig — funktioniert direkt im Browser.',

  verifying: 'Sitzung wird geprüft…',
  notFoundTitle: 'Sitzung nicht gefunden',
  notFoundDefault: 'Prüfe den Code oder deine Internetverbindung.',
  notFoundDetail: 'Keine Sitzung mit diesem Code gefunden. Prüfe den Code oder frage den Referenten nach dem Einladungslink.',
  tryAnotherTitle: 'Anderen Code versuchen',
  retryCurrent: 'Mit dem aktuellen Code erneut versuchen ({code})',

  endedTitleRoomFull: 'Sitzung ist voll',
  endedTitleNotFound: 'Sitzung nicht gefunden',
  endedTitleAlreadyEnded: 'Diese Sitzung ist beendet',
  endedTitleDefault: 'Sitzung beendet',
  endedHostTimeout: 'Die Sitzung wurde beendet, weil die Verbindung des Referenten zu lange unterbrochen war.',
  endedExpired: 'Die Sitzung hat ihre maximale Dauer erreicht.',
  endedServerShutdown: 'Der Streaming-Server wurde neu gestartet, daher endete die Sitzung.',
  endedRoomFull: 'Die Sitzung hat die maximale Zahl an Zuhörern erreicht. Versuche es gleich noch einmal.',
  endedNotFound: 'Keine Sitzung mit diesem Code gefunden. Sie ist vielleicht beendet oder der Server wurde neu gestartet.',
  endedAlreadyEnded: 'Diese Sitzung ist bereits beendet. Bitte den Referenten um einen neuen Sitzungscode.',
  endedLost: 'Die Verbindung zum Streaming-Server wurde getrennt; die Sitzung kann nicht fortgesetzt werden.',
  endedHostEnded: 'Der Referent hat die Sitzung beendet. Danke fürs Zuhören.',
  endedSessionCode: 'Sitzungscode:',
  joinAnother: 'Mit anderem Code beitreten',
  backHome: 'Zurück zur Startseite',
  endedClosed: 'Die Sitzung wurde geschlossen.',

  liveSessionEyebrow: 'Live-Sitzung',
  sessionWithHost: 'Sitzung von {name}',
  liveSessionTitle: 'Live-Übersetzungssitzung',
  fromTo: 'Von {source} nach {target}',
  listenersNow: '{n} hören jetzt zu',
  demoMode: 'Demo-Modus',
  codeLabel: 'Sitzungscode:',
  targetLangLabel: 'Übersetzungssprache',
  targetLangHint: 'Wähle die Sprache, die du lesen und hören möchtest. Du kannst sie später ändern.',
  targetDialectLabel: 'Arabischer Dialekt',
  targetDialectHint: 'Wähle den arabischen Dialektstil, den du lesen und hören möchtest. Standardarabisch ist die Voreinstellung.',
  howFollow: 'Wie möchtest du teilnehmen?',
  modeSwitchHint: 'Du kannst den Modus jederzeit während der Sitzung wechseln.',
  joinNow: 'Jetzt beitreten',
  audioUnlockHint: 'Tippe auf „Jetzt beitreten“, um Audio zu aktivieren — am besten mit Kopfhörern.',
  textOnlyHint: 'Der Textmodus benötigt keine Audio-Berechtigung.',
  modeCardsAria: 'Wähle, wie du teilnehmen möchtest',
  modeSegmentedAria: 'Wiedergabemodus',

  joining: 'Beitritt läuft…',
  live: 'Live',
  hostOffline: 'Referent offline',
  joiningBanner: 'Beitritt zur Sitzung…',
  reconnectingTitle: 'Verbindung unterbrochen — neuer Versuch läuft',
  reconnectingDetail: 'Der Stream wird automatisch fortgesetzt, sobald das Netz wieder da ist.',
  hostDisconnectedTitle: 'Verbindung des Referenten kurzzeitig unterbrochen',
  waitingHostSeconds: 'Warten auf den Referenten (noch ca. {seconds} s)…',
  waitingHost: 'Warten auf den Referenten…',
  noticeTitle: 'Hinweis',
  dismiss: 'Ausblenden',
  leave: 'Verlassen',
  captionsSectionAria: 'Live-Übersetzung',
  captionsToolbarTitle: 'Live-Übersetzung — {lang}',
  fontGroupAria: 'Schriftgröße der Untertitel',
  fontSmallerAria: 'Untertitel-Schrift verkleinern',
  fontLargerAria: 'Untertitel-Schrift vergrößern',
  emptyJoining: 'Verbindung zur Sitzung…',
  emptyWaiting: 'Warten auf den Beginn des Sprechens…',
  emptyHintAudio: 'Die Übersetzung erscheint hier und du hörst sie gleichzeitig auf {lang}.',
  emptyHintText: 'Die schriftliche Übersetzung erscheint hier, sobald der Referent zu sprechen beginnt.',
  audioOnlyNow: 'Du hörst jetzt die übersetzte Tonausgabe',
  audioReady: 'Die übersetzte Tonausgabe ist bereit',
  audioOnlyHint: 'Aktueller Modus: Nur Ton. Wechsle zu Ton + Untertitel, um auch den Text zu sehen.',
  audioReadyHint: 'Wechsle zu Ton + Untertitel oder Nur Text, um die schriftliche Übersetzung zu sehen.',
  audioSectionAria: 'Audio-Stream',
  latestCaption: 'Neueste Übersetzung',
  captionsAria: 'Live-Übersetzung',
  untranslatedChip: 'Nur Original',
  textOnlyChip: 'Nur Text',

  ttsUnsupported: 'Dein Browser unterstützt keine Sprachausgabe; die schriftliche Übersetzung funktioniert weiterhin.',
  modeSwitchDelayed: 'Der Moduswechsel wird übernommen, sobald die Verbindung zum Server wieder da ist.',
  langSwitchDelayed: 'Der Sprachwechsel wird übernommen, sobald die Verbindung zum Server wieder da ist.',
  dialectSwitchDelayed: 'Der Dialektwechsel wird übernommen, sobald die Verbindung zum Server wieder da ist.',
  rateLimited: 'Zu viele Nachrichten in kurzer Zeit. Warte einen Moment und versuche es erneut.',
  genericStreamError: 'Beim Stream ist ein unerwarteter Fehler aufgetreten.',
  errorNetwork: 'Der Server ist nicht erreichbar. Prüfe deine Internetverbindung und versuche es erneut.',
  errorGeneric: 'Etwas ist schiefgelaufen. Bitte versuche es erneut.',
  sessionEndedDetail: 'Diese Sitzung ist beendet.',
  sessionNotFoundDetail: 'Diese Sitzung wurde nicht gefunden. Vielleicht ist sie beendet.',
  sessionRejectedDetail: 'Der Server hat die Verbindung zu dieser Sitzung abgelehnt. Versuche es erneut oder bitte um einen neuen Code.',
};

const HE: ListenerStrings = {
  uiLangLabel: 'שפת הממשק',
  pageTitle: 'תרגום חי — מאזין',
  brandName: 'תרגום חי',
  brandSub: 'למאזין',
  hostLink: 'אני המרצה',

  joinTitle: 'הצטרפות למפגש תרגום',
  joinLead: 'הזינו את קוד המפגש בן 6 התווים, או סרקו את קוד ה-QR שמוצג על מסך המרצה.',
  invalidCode: 'הקוד "{code}" אינו תקין: הקוד מורכב מ-6 אותיות או ספרות (ללא 0, 1, O, I או L).',
  codeFormLabel: 'או הזינו את קוד המפגש',
  codeFormButton: 'הצטרפות',
  codeFormError: 'קוד מפגש מורכב מ-6 אותיות או ספרות (ללא 0, 1, O, I או L).',
  noInstallHint: 'אין צורך להתקין אפליקציה — הכול עובד ישירות בדפדפן.',

  verifying: 'בודק את המפגש…',
  notFoundTitle: 'המפגש לא נמצא',
  notFoundDefault: 'בדקו את הקוד או את החיבור לאינטרנט.',
  notFoundDetail: 'לא נמצא מפגש עם הקוד הזה. בדקו את הקוד או בקשו מהמרצה את קישור ההזמנה.',
  tryAnotherTitle: 'נסו קוד אחר',
  retryCurrent: 'ניסיון חוזר עם הקוד הנוכחי ({code})',

  endedTitleRoomFull: 'המפגש מלא',
  endedTitleNotFound: 'המפגש לא נמצא',
  endedTitleAlreadyEnded: 'המפגש הזה הסתיים',
  endedTitleDefault: 'המפגש הסתיים',
  endedHostTimeout: 'המפגש הסתיים כי החיבור של המרצה נותק למשך זמן ארוך מהמותר.',
  endedExpired: 'המפגש הגיע למשך הזמן המרבי.',
  endedServerShutdown: 'שרת השידור הופעל מחדש, ולכן המפגש הסתיים.',
  endedRoomFull: 'המפגש הגיע למספר המרבי של מאזינים. נסו שוב בעוד רגע.',
  endedNotFound: 'לא נמצא מפגש עם הקוד הזה. ייתכן שהוא הסתיים או שהשרת הופעל מחדש.',
  endedAlreadyEnded: 'המפגש הזה כבר הסתיים. בקשו מהמרצה קוד מפגש חדש.',
  endedLost: 'החיבור לשרת השידור נותק, ולכן אי אפשר להמשיך את המפגש.',
  endedHostEnded: 'המרצה סיים את המפגש. תודה שהאזנתם.',
  endedSessionCode: 'קוד המפגש:',
  joinAnother: 'הצטרפות עם קוד אחר',
  backHome: 'חזרה לדף הבית',
  endedClosed: 'המפגש נסגר.',

  liveSessionEyebrow: 'מפגש חי',
  sessionWithHost: 'המפגש של {name}',
  liveSessionTitle: 'מפגש תרגום חי',
  fromTo: 'מ־{source} אל {target}',
  listenersNow: '{n} מאזינים כעת',
  demoMode: 'מצב הדגמה',
  codeLabel: 'קוד המפגש:',
  targetLangLabel: 'שפת התרגום',
  targetLangHint: 'בחרו את השפה שבה תרצו לקרוא ולשמוע. אפשר לשנות אותה בהמשך.',
  targetDialectLabel: 'ניב ערבי',
  targetDialectHint: 'בחרו את סגנון הניב הערבי שבו תרצו לקרוא ולשמוע. ערבית ספרותית היא ברירת המחדל.',
  howFollow: 'כיצד תרצו להשתתף?',
  modeSwitchHint: 'אפשר להחליף מצב בכל שלב במהלך המפגש.',
  joinNow: 'הצטרפות עכשיו',
  audioUnlockHint: 'הקישו על "הצטרפות עכשיו" כדי להפעיל שמע — עדיף עם אוזניות.',
  textOnlyHint: 'מצב טקסט בלבד אינו דורש הרשאת שמע.',
  modeCardsAria: 'בחרו כיצד לעקוב',
  modeSegmentedAria: 'מצב האזנה',

  joining: 'מצטרף…',
  live: 'שידור חי',
  hostOffline: 'המרצה לא מחובר',
  joiningBanner: 'מצטרף למפגש…',
  reconnectingTitle: 'החיבור נותק — מנסה שוב',
  reconnectingDetail: 'השידור יחודש אוטומטית כשהרשת תחזור.',
  hostDisconnectedTitle: 'החיבור של המרצה נותק זמנית',
  waitingHostSeconds: 'ממתין לשובו של המרצה (כ-{seconds} שניות)…',
  waitingHost: 'ממתין לשובו של המרצה…',
  noticeTitle: 'הערה',
  dismiss: 'הסתרה',
  leave: 'יציאה',
  captionsSectionAria: 'תרגום חי',
  captionsToolbarTitle: 'תרגום חי — {lang}',
  fontGroupAria: 'גודל גופן הכיתוביות',
  fontSmallerAria: 'הקטנת גופן הכיתוביות',
  fontLargerAria: 'הגדלת גופן הכיתוביות',
  emptyJoining: 'מתחבר למפגש…',
  emptyWaiting: 'ממתין שהדיבור יתחיל…',
  emptyHintAudio: 'התרגום יופיע כאן ותשמעו אותו בשפה {lang} בו בזמן.',
  emptyHintText: 'התרגום הכתוב יופיע כאן ברגע שהמרצה יתחיל לדבר.',
  audioOnlyNow: 'אתם מאזינים לתרגום הקולי',
  audioReady: 'התרגום הקולי מוכן',
  audioOnlyHint: 'המצב הנוכחי: שמע בלבד. עברו ל"שמע + כיתוביות" כדי לראות גם את הטקסט.',
  audioReadyHint: 'עברו ל"שמע + כיתוביות" או "טקסט בלבד" כדי לראות את התרגום הכתוב.',
  audioSectionAria: 'שידור השמע',
  latestCaption: 'התרגום האחרון',
  captionsAria: 'תרגום חי',
  untranslatedChip: 'רק המקור',
  textOnlyChip: 'טקסט בלבד',

  ttsUnsupported: 'הדפדפן שלך לא תומך בהמרת טקסט לדיבור; התרגום הכתוב ימשיך לעבוד.',
  modeSwitchDelayed: 'החלפת המצב תיושם כשהחיבור לשרת יחזור.',
  langSwitchDelayed: 'החלפת השפה תיושם כשהחיבור לשרת יחזור.',
  dialectSwitchDelayed: 'החלפת הניב תיושם כשהחיבור לשרת יחזור.',
  rateLimited: 'נשלחו יותר מדי הודעות בזמן קצר. המתינו רגע ונסו שוב.',
  genericStreamError: 'אירעה שגיאה בלתי צפויה במהלך השידור.',
  errorNetwork: 'לא ניתן להתחבר לשרת. בדקו את החיבור לאינטרנט ונסו שוב.',
  errorGeneric: 'משהו השתבש. נסו שוב.',
  sessionEndedDetail: 'המפגש הזה הסתיים.',
  sessionNotFoundDetail: 'המפגש הזה לא נמצא. ייתכן שהוא הסתיים.',
  sessionRejectedDetail: 'השרת דחה את ההתחברות למפגש. נסו שוב או בקשו קוד חדש.',
};

export const LISTENER_STRINGS: Record<UiLang, ListenerStrings> = {
  ar: AR,
  en: EN,
  de: DE,
  he: HE,
};

export interface LandingStrings {
  brandName: string;
  uiLangLabel: string;
  codeFormLabel: string;
  codeFormButton: string;
  codeFormError: string;
  skipToContent: string;
  brandSub: string;
  navAria: string;
  forHosts: string;
  forListeners: string;
  editorLink: string;
  heroEyebrow: string;
  heroTitle: string;
  heroTitleAccent: string;
  heroLead: string;
  startHost: string;
  joinListener: string;
  heroLangsAria: string;
  autoDetect: string;
  stageLive: string;
  stageMetaLabel: string;
  stageMetaBook: string;
  /** Numeric verse reference rendered LTR-isolated (e.g. "٣:١٦", "3:16", "3,16"). */
  stageMetaRef: string;
  featuresEyebrow: string;
  featuresTitle: string;
  feature1Title: string;
  feature1Body: string;
  feature2Title: string;
  feature2Body: string;
  feature3Title: string;
  feature3Body: string;
  feature4Title: string;
  feature4Body: string;
  stepsEyebrow: string;
  stepsTitle: string;
  stepNumbers: [string, string, string];
  step1Title: string;
  step1Body: string;
  step2Title: string;
  step2Body: string;
  step3Title: string;
  step3Body: string;
  joinEyebrow: string;
  joinTitle: string;
  joinBody: string;
  dialectsAria: string;
  joinHint: string;
  footerBrand: string;
  footerNote: string;
}

const LANDING_AR: LandingStrings = {
  brandName: 'ترجمة مباشرة',
  uiLangLabel: 'لغة الواجهة',
  codeFormLabel: 'أو أدخل رمز الجلسة',
  codeFormButton: 'انضم',
  codeFormError: 'رمز الجلسة ستة أحرف أو أرقام (بدون 0 أو 1 أو O أو I أو L).',
  skipToContent: 'تخطَّ إلى المحتوى',
  brandSub: 'للتعليم الكتابي',
  navAria: 'التنقل الرئيسي',
  forHosts: 'للمحاضر',
  forListeners: 'للمستمع',
  editorLink: 'لوحة المحرر',
  heroEyebrow: 'ترجمة فورية · نص وصوت',
  heroTitle: 'اسمع التعليم بلغتك',
  heroTitleAccent: ' وتابع الترجمة لحظة بلحظة',
  heroLead:
    'تطبيق ويب يعمل من المتصفح مباشرة: المحاضر يتحدّث بالعربية أو الإنجليزية أو الألمانية أو العبرية أو الفرنسية، وكل مستمع يختار لغة الترجمة التي يريدها — العربية أو الإنجليزية أو الألمانية أو العبرية — نصًّا وصوتًا، دون تثبيت أي تطبيق.',
  startHost: 'ابدأ جلسة كمحاضر',
  joinListener: 'انضم كمستمع',
  heroLangsAria: 'اللغات المدعومة للمتحدث',
  autoDetect: 'اكتشاف تلقائي',
  stageLive: 'مباشر',
  stageMetaLabel: 'فان دايك',
  stageMetaBook: 'يوحنا',
  stageMetaRef: '٣:١٦',
  featuresEyebrow: 'لماذا «ترجمة مباشرة»؟',
  featuresTitle: 'مصمَّم لاجتماعات التعليم والوعظ',
  feature1Title: 'تأخير منخفض أثناء الكلام',
  feature1Body:
    'تُنقل كل جملة فور انتهاء المحاضر منها، فتظهر الترجمة بلغة المستمع بعد ثوانٍ قليلة، مع صوت مُخلَّق لمن أراد الاستماع.',
  feature2Title: 'فان دايك للعربية وترجمة طبيعية للغات الأخرى',
  feature2Body:
    'عند الترجمة إلى العربية تُقدَّم صياغة ترجمة فان دايك للآيات الكتابية، وعند اختيار الإنجليزية أو الألمانية أو العبرية تُترجم الآيات بأسلوب كتابي واضح في اللغة المختارة.',
  feature3Title: 'ثلاثة أوضاع ولغة يختارها المستمع',
  feature3Body:
    '«صوت + نص»، «صوت فقط»، أو «نص فقط» — مع إمكانية تبديل الوضع ولغة الترجمة في أي لحظة، وتغيير لغة الواجهة نفسها بين العربية والإنجليزية والألمانية والعبرية.',
  feature4Title: 'حفظ الجلسة اختياري وعلى جهاز المحاضر',
  feature4Body:
    'يمكن للمحاضر تفعيل تسجيل صوت الجلسة على جهازه فقط، ثم تنزيل النص والتسجيل أو إرسالهما إلى بريده عند الانتهاء. لا يُرسَل شيء تلقائيًا ولا يُخزَّن الصوت على الخادم.',
  stepsEyebrow: 'كيف تعمل؟',
  stepsTitle: 'ثلاث خطوات من الميكروفون إلى الأذن',
  stepNumbers: ['١', '٢', '٣'],
  step1Title: 'المحاضر يفتح جلسة',
  step1Body:
    'يختار لغة المتحدث (ومنها العربية) واللهجة، ثم يسمح للميكروفون. يظهر له رمز الجلسة ورمز QR فورًا.',
  step2Title: 'المستمعون ينضمّون بالرمز',
  step2Body:
    'يمسح المستمع رمز QR بهاتفه أو يُدخل الرمز المكوّن من ستة أحرف، ثم يختار لغة الترجمة ولغة الواجهة وطريقة المتابعة.',
  step3Title: 'الترجمة تصل نصًّا وصوتًا',
  step3Body:
    'تظهر الترجمة على الشاشة وتُقرأ صوتيًا بلغة المستمع المختارة، ويمكن للمحاضر حفظ النص والتسجيل عند انتهاء الجلسة.',
  joinEyebrow: 'للمستمعين',
  joinTitle: 'لديك رمز جلسة؟',
  joinBody:
    'أدخل الرمز المكوّن من ستة أحرف كما يظهر على شاشة المحاضر، أو انضم مباشرة عبر رابط الدعوة أو رمز QR، ثم اختر لغتك.',
  dialectsAria: 'اللهجات العربية المتاحة للترجمة',
  joinHint: 'لا حاجة إلى حساب للمستمعين، ولا إلى تثبيت تطبيق — التطبيق يعمل من المتصفح، ويمكن إضافته إلى الشاشة الرئيسية.',
  footerBrand: 'ترجمة مباشرة — للمحاضر والمستمع في اجتماعات التعليم الكتابي.',
  footerNote: 'الترجمة الآلية قد تخطئ؛ راجع النص الأصلي عند الحاجة، وخاصة في الاقتباسات الكتابية.',
};

const LANDING_EN: LandingStrings = {
  brandName: 'Live Translation',
  uiLangLabel: 'Interface language',
  codeFormLabel: 'Or enter the session code',
  codeFormButton: 'Join',
  codeFormError: 'Session codes are 6 letters or digits (no 0, 1, O, I or L).',
  skipToContent: 'Skip to content',
  brandSub: 'For Bible teaching',
  navAria: 'Main navigation',
  forHosts: 'For speakers',
  forListeners: 'For listeners',
  editorLink: 'Editor panel',
  heroEyebrow: 'Live translation · text & audio',
  heroTitle: 'Hear the teaching in your language',
  heroTitleAccent: ' and follow the translation live',
  heroLead:
    'A web app that runs straight in the browser: the speaker talks in Arabic, English, German, Hebrew or French, and every listener picks the translation language they want — Arabic, English, German or Hebrew — as captions and audio, with no app to install.',
  startHost: 'Start a session as speaker',
  joinListener: 'Join as listener',
  heroLangsAria: 'Speaker languages supported',
  autoDetect: 'Auto-detect',
  stageLive: 'Live',
  stageMetaLabel: 'Van Dyke',
  stageMetaBook: 'John',
  stageMetaRef: '3:16',
  featuresEyebrow: 'Why Live Translation?',
  featuresTitle: 'Built for teaching and preaching meetings',
  feature1Title: 'Low latency while speaking',
  feature1Body:
    'Each sentence is translated as soon as the speaker finishes it, so the listener sees it in their language within seconds — with synthesized audio for those who want to listen.',
  feature2Title: 'Van Dyke for Arabic, natural translations for other languages',
  feature2Body:
    'Arabic translations follow the Van Dyke wording for Scripture quotations; English, German and Hebrew targets use clear, natural Bible translation in the chosen language.',
  feature3Title: 'Three listening modes and a language each listener chooses',
  feature3Body:
    'Audio + captions, Audio only, or Text only — switch mode and translation language at any time, and change the interface language itself between Arabic, English, German and Hebrew.',
  feature4Title: 'Optional session saving on the speaker’s device',
  feature4Body:
    'The speaker can record the session audio locally on their own device, then download the transcript and recording or email them at the end. Nothing is uploaded automatically and no audio is stored on the server.',
  stepsEyebrow: 'How it works',
  stepsTitle: 'Three steps from microphone to ear',
  stepNumbers: ['1', '2', '3'],
  step1Title: 'The speaker opens a session',
  step1Body:
    'Pick the speaker language (including Arabic) and dialect, then allow the microphone. The session code and QR appear immediately.',
  step2Title: 'Listeners join with the code',
  step2Body:
    'Scan the QR code on a phone or type the 6-character code, then choose the translation language, interface language and listening mode.',
  step3Title: 'Translation arrives as text and audio',
  step3Body:
    'Captions appear on screen and are spoken in the listener’s chosen language. The speaker can save the transcript and recording when the session ends.',
  joinEyebrow: 'For listeners',
  joinTitle: 'Have a session code?',
  joinBody:
    'Enter the 6-character code shown on the speaker’s screen, or join directly via the invite link or QR code, then choose your language.',
  dialectsAria: 'Arabic dialects available for translation',
  joinHint: 'No listener account and no app install needed — it runs in the browser and can be added to your home screen.',
  footerBrand: 'Live Translation — for speakers and listeners in Bible teaching meetings.',
  footerNote: 'Automated translation can make mistakes; check the original text when needed, especially for Scripture quotations.',
};

const LANDING_DE: LandingStrings = {
  brandName: 'Live-Übersetzung',
  uiLangLabel: 'Sprache der Oberfläche',
  codeFormLabel: 'Oder Sitzungscode eingeben',
  codeFormButton: 'Beitreten',
  codeFormError: 'Sitzungscodes bestehen aus 6 Buchstaben oder Ziffern (ohne 0, 1, O, I oder L).',
  skipToContent: 'Zum Inhalt springen',
  brandSub: 'Für Bibelunterricht',
  navAria: 'Hauptnavigation',
  forHosts: 'Für Referenten',
  forListeners: 'Für Zuhörer',
  editorLink: 'Editor-Panel',
  heroEyebrow: 'Live-Übersetzung · Text & Ton',
  heroTitle: 'Höre die Predigt in deiner Sprache',
  heroTitleAccent: ' und folge der Übersetzung live',
  heroLead:
    'Eine Web-App, die direkt im Browser läuft: Der Referent spricht Arabisch, Englisch, Deutsch, Hebräisch oder Französisch, und jeder Zuhörer wählt seine Übersetzungssprache — Arabisch, Englisch, Deutsch oder Hebräisch — als Text und Ton, ohne App-Installation.',
  startHost: 'Sitzung als Referent starten',
  joinListener: 'Als Zuhörer beitreten',
  heroLangsAria: 'Unterstützte Sprachen des Referenten',
  autoDetect: 'Automatisch',
  stageLive: 'Live',
  stageMetaLabel: 'Van Dyke',
  stageMetaBook: 'Johannes',
  stageMetaRef: '3,16',
  featuresEyebrow: 'Warum Live-Übersetzung?',
  featuresTitle: 'Gemacht für Lehr- und Predigtveranstaltungen',
  feature1Title: 'Geringe Verzögerung beim Sprechen',
  feature1Body:
    'Jeder Satz wird übersetzt, sobald der Referent ihn beendet hat – die Übersetzung erscheint innerhalb von Sekunden in der Sprache des Zuhörers, auf Wunsch mit Sprachausgabe.',
  feature2Title: 'Van Dyke für Arabisch, natürliche Übersetzungen für andere Sprachen',
  feature2Body:
    'Arabische Übersetzungen folgen bei Bibelzitaten dem Wortlaut der Van-Dyke-Übersetzung; für Englisch, Deutsch und Hebräisch werden Bibelstellen klar und natürlich in der gewählten Sprache wiedergegeben.',
  feature3Title: 'Drei Modi und eine Sprache, die jeder Zuhörer wählt',
  feature3Body:
    'Ton + Untertitel, Nur Ton oder Nur Text – Modus und Übersetzungssprache lassen sich jederzeit wechseln, ebenso die Oberflächensprache zwischen Arabisch, Englisch, Deutsch und Hebräisch.',
  feature4Title: 'Optionale Sitzungsspeicherung auf dem Gerät des Referenten',
  feature4Body:
    'Der Referent kann den Sitzungston lokal auf dem eigenen Gerät aufnehmen und am Ende Text und Aufnahme herunterladen oder per E-Mail senden. Nichts wird automatisch hochgeladen, und auf dem Server wird kein Ton gespeichert.',
  stepsEyebrow: 'So funktioniert es',
  stepsTitle: 'Drei Schritte vom Mikrofon zum Ohr',
  stepNumbers: ['1', '2', '3'],
  step1Title: 'Der Referent startet eine Sitzung',
  step1Body:
    'Sprache des Referenten (auch Arabisch) und Dialekt wählen, dann das Mikrofon erlauben. Sitzungscode und QR-Code erscheinen sofort.',
  step2Title: 'Zuhörer treten mit dem Code bei',
  step2Body:
    'QR-Code mit dem Handy scannen oder den 6-stelligen Code eingeben, dann Übersetzungssprache, Oberflächensprache und Modus wählen.',
  step3Title: 'Die Übersetzung kommt als Text und Ton',
  step3Body:
    'Die Übersetzung erscheint auf dem Bildschirm und wird in der gewählten Sprache vorgelesen. Am Ende kann der Referent Text und Aufnahme speichern.',
  joinEyebrow: 'Für Zuhörer',
  joinTitle: 'Du hast einen Sitzungscode?',
  joinBody:
    'Gib den 6-stelligen Code ein, der auf dem Bildschirm des Referenten steht, oder tritt direkt über Einladungslink oder QR-Code bei, und wähle dann deine Sprache.',
  dialectsAria: 'Verfügbare arabische Dialekte für die Übersetzung',
  joinHint: 'Kein Zuhörer-Konto und keine App-Installation nötig – läuft im Browser und kann zum Startbildschirm hinzugefügt werden.',
  footerBrand: 'Live-Übersetzung — für Referenten und Zuhörer in Bibelunterricht-Veranstaltungen.',
  footerNote: 'Automatische Übersetzungen können Fehler enthalten; prüfe bei Bedarf den Originaltext, besonders bei Bibelzitaten.',
};

const LANDING_HE: LandingStrings = {
  brandName: 'תרגום חי',
  uiLangLabel: 'שפת הממשק',
  codeFormLabel: 'או הזינו את קוד המפגש',
  codeFormButton: 'הצטרפות',
  codeFormError: 'קוד מפגש מורכב מ-6 אותיות או ספרות (ללא 0, 1, O, I או L).',
  skipToContent: 'דלג לתוכן',
  brandSub: 'ללימוד המקרא',
  navAria: 'ניווט ראשי',
  forHosts: 'למרצים',
  forListeners: 'למאזינים',
  editorLink: 'לוח העורך',
  heroEyebrow: 'תרגום חי · טקסט ושמע',
  heroTitle: 'שמעו את השיעור בשפה שלכם',
  heroTitleAccent: ' ועקבו אחרי התרגום בזמן אמת',
  heroLead:
    'אפליקציית ווב שפועלת ישירות בדפדפן: המרצה מדבר בערבית, אנגלית, גרמנית, עברית או צרפתית, וכל מאזין בוחר את שפת התרגום הרצויה לו — ערבית, אנגלית, גרמנית או עברית — כטקסט וקול, בלי להתקין אפליקציה.',
  joinListener: 'הצטרפות כמאזין',
  startHost: 'פתיחת מפגש כמרצה',
  heroLangsAria: 'שפות דיבור נתמכות',
  autoDetect: 'זיהוי אוטומטי',
  stageLive: 'שידור חי',
  stageMetaLabel: 'ואן דייק',
  stageMetaBook: 'יוחנן',
  stageMetaRef: '3:16',
  featuresEyebrow: 'למה תרגום חי?',
  featuresTitle: 'בנוי למפגשי לימוד ודרשה',
  feature1Title: 'השהיה קצרה בזמן הדיבור',
  feature1Body:
    'כל משפט מתורגם מיד עם סיום דברי המרצה, כך שהמאזין רואה אותו בשפתו תוך שניות — עם קול סינתטי למי שרוצה להאזין.',
  feature2Title: 'ואן דייק לערבית ותרגום טבעי לשפות אחרות',
  feature2Body:
    'תרגום לערבית עוקב אחרי נוסח ואן דייק בציטוטי מקרא; ביעדי אנגלית, גרמנית ועברית מתורגמים הפסוקים בנוסח מקראי ברור וטבעי בשפה הנבחרת.',
  feature3Title: 'שלושה מצבי האזנה ושפה שכל מאזין בוחר',
  feature3Body:
    'שמע + כיתוביות, שמע בלבד או טקסט בלבד — אפשר להחליף מצב ושפת תרגום בכל שלב, וגם להחליף את שפת הממשק בין ערבית, אנגלית, גרמנית ועברית.',
  feature4Title: 'שמירת המפגש אופציונלית ועל המכשיר של המרצה',
  feature4Body:
    'המרצה יכול להקליט את שמע המפגש מקומית במכשיר שלו, ובסיום להוריד את הטקסט וההקלטה או לשלוח אותם למייל. שום דבר לא מועלה אוטומטית ושמע אינו נשמר בשרת.',
  stepsEyebrow: 'איך זה עובד?',
  stepsTitle: 'שלושה שלבים מהמיקרופון לאוזן',
  stepNumbers: ['1', '2', '3'],
  step1Title: 'המרצה פותח מפגש',
  step1Body: 'בוחרים שפת דיבור (כולל ערבית) וניב, ומאשרים מיקרופון. קוד המפגש וקוד ה-QR מופיעים מיד.',
  step2Title: 'המאזינים מצטרפים עם הקוד',
  step2Body: 'סורקים את קוד ה-QR בטלפון או מקלידים את הקוד בן 6 התווים, ובוחרים שפת תרגום, שפת ממשק ומצב האזנה.',
  step3Title: 'התרגום מגיע כטקסט וקול',
  step3Body: 'התרגום מופיע על המסך ונקרא בקול בשפה שנבחרה. בסיום המפגש המרצה יכול לשמור את הטקסט וההקלטה.',
  joinEyebrow: 'למאזינים',
  joinTitle: 'יש לכם קוד מפגש?',
  joinBody: 'הזינו את הקוד בן 6 התווים שמופיע על מסך המרצה, או הצטרפו ישירות דרך קישור ההזמנה או קוד ה-QR, ואז בחרו את השפה.',
  dialectsAria: 'ניבי ערבית זמינים לתרגום',
  joinHint: 'אין צורך בחשבון מאזין או בהתקנת אפליקציה — הכול פועל בדפדפן ואפשר להוסיף למסך הבית.',
  footerBrand: 'תרגום חי — למרצים ולמאזינים במפגשי לימוד מקרא.',
  footerNote: 'תרגום אוטומטי עלול לטעות; בדקו את המקור בעת הצורך, במיוחד בציטוטי מקרא.',
};

export const LANDING_STRINGS: Record<UiLang, LandingStrings> = {
  ar: LANDING_AR,
  en: LANDING_EN,
  de: LANDING_DE,
  he: LANDING_HE,
};

const SOURCE_LANG_LABELS: Record<UiLang, Record<string, string>> = {
  ar: Object.fromEntries(SOURCE_LANGS.map((l) => [l.code, l.labelAr])),
  en: { auto: 'Auto-detect', ar: 'Arabic', en: 'English', de: 'German', he: 'Hebrew', fr: 'French' },
  de: { auto: 'Automatisch', ar: 'Arabisch', en: 'Englisch', de: 'Deutsch', he: 'Hebräisch', fr: 'Französisch' },
  he: { auto: 'זיהוי אוטומטי', ar: 'ערבית', en: 'אנגלית', de: 'גרמנית', he: 'עברית', fr: 'צרפתית' },
};

const DIALECT_LABELS: Record<UiLang, Record<string, string>> = {
  ar: Object.fromEntries(TARGET_DIALECTS.map((d) => [d.id, d.labelAr])),
  en: {
    msa: 'Modern Standard Arabic',
    gulf: 'Gulf Arabic',
    egyptian: 'Egyptian Arabic',
    levantine: 'Levantine Arabic',
    maghrebi: 'Maghrebi Arabic',
  },
  de: {
    msa: 'Modernes Hocharabisch',
    gulf: 'Golf-Arabisch',
    egyptian: 'Ägyptisch-Arabisch',
    levantine: 'Levantinisch-Arabisch',
    maghrebi: 'Maghrebinisch-Arabisch',
  },
  he: {
    msa: 'ערבית ספרותית',
    gulf: 'ערבית מפרצית',
    egyptian: 'ערבית מצרית',
    levantine: 'ערבית לבנטינית',
    maghrebi: 'ערבית מגרבית',
  },
};

export function sourceLangLabelFor(code: SourceLang | string, uiLang: UiLang): string {
  return SOURCE_LANG_LABELS[uiLang][code] ?? code;
}

export function dialectLabelFor(id: TargetDialect | string, uiLang: UiLang): string {
  return DIALECT_LABELS[uiLang][id] ?? id;
}

/** Native name of a target language ("English", "Deutsch", "עברית", "العربية"). */
export function targetLangNativeLabel(lang: TargetLang): string {
  return TARGET_LANGS.find((l) => l.id === lang)?.nativeLabel ?? lang;
}

const TARGET_LANG_LABELS: Record<UiLang, Record<TargetLang, string>> = {
  ar: { ar: 'العربية', en: 'الإنجليزية', de: 'الألمانية', he: 'العبرية' },
  en: { ar: 'Arabic', en: 'English', de: 'German', he: 'Hebrew' },
  de: { ar: 'Arabisch', en: 'Englisch', de: 'Deutsch', he: 'Hebräisch' },
  he: { ar: 'ערבית', en: 'אנגלית', de: 'גרמנית', he: 'עברית' },
};

/** Target language name in the listener UI language (for sentences like "From Arabic to German"). */
export function targetLangLabelFor(lang: TargetLang, uiLang: UiLang): string {
  return TARGET_LANG_LABELS[uiLang][lang] ?? lang;
}
