import { ApiError } from './api';

/** Expected, user-facing failure with an Arabic message. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly code = 'app',
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Maps any thrown value to a short Arabic message that is safe to display. */
export function describeError(err: unknown): string {
  if (err instanceof AppError) return err.message;
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'network':
        return err.message;
      case 'at_capacity':
        return 'الخادم ممتلئ حاليًا ولا يمكنه استقبال جلسات جديدة. حاول بعد قليل.';
      case 'rate_limited':
        return 'طلبات كثيرة خلال وقت قصير. انتظر دقيقة ثم أعد المحاولة.';
      case 'unauthorized':
        return 'تعذّر التحقق من حسابك. سجّل الدخول مجددًا ثم أعد المحاولة.';
      case 'access_code_required':
      case 'access_code_invalid':
        return 'يتطلب هذا التطبيق رمز دخول صحيحًا. أدخل الرمز ثم أعد المحاولة.';
      case 'invalid_request':
        return 'بيانات الجلسة غير صحيحة. أعد اختيار اللغة واللهجة.';
      case 'origin_not_allowed':
        return 'هذا الموقع غير مسموح له بالاتصال بالخادم. راجع إعداد ALLOWED_ORIGINS.';
      case 'reporting_disabled':
        return 'خدمة إرسال الجلسة إلى البريد غير مفعّلة على الخادم حاليًا. نزّل النص أو التسجيل من الأزرار أدناه.';
      case 'email_failed':
        return 'تعذّر إرسال الجلسة إلى بريدك الآن. حاول مرة أخرى بعد قليل، أو نزّل النص والتسجيل.';
      case 'host_auth_failed':
        return 'انتهت صلاحية إرسال هذه الجلسة. أعد تحميل الصفحة أو ابدأ جلسة جديدة ثم أرسل الجلسة قبل انتهاء صلاحيتها.';
      case 'payload_too_large':
        return 'حجم الجلسة أكبر من المسموح لإرسالها بالبريد. نزّل النص والتسجيل على جهازك بدلًا من ذلك.';
      default:
        return 'حدث خطأ غير متوقع من الخادم. حاول مرة أخرى.';
    }
  }
  if (err instanceof Error && err.message) return err.message;
  return 'حدث خطأ غير متوقع. حاول مرة أخرى.';
}
