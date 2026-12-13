import { validEmail, validPhone } from "@/lib/cabinet-field-validation";
import { readLegacyJson } from "@/lib/legacy-request-body";
import { NextResponse } from "next/server";
import { createPayment, validatePaymentCreationPrerequisites } from "@/lib/payment-provider";
import { createStoredFairApplication, listStoredFairApplications, markStoredFairApplicationPaid } from "@/lib/fair-application-store";
import { createFairApplication, listFairApplications } from "@/lib/mock-store";
import { shouldShowFallbackContent } from "@/lib/runtime-mode";
import { getAuthenticatedRequestUser, isAdminRequest } from "@/lib/server-auth";
import { validateMediaStoragePathsForUser } from "@/lib/storage-upload";
import { isSupabaseRestConfigured } from "@/lib/supabase-rest";
import { TURNSTILE_ERROR_MESSAGE, verifyTurnstileToken } from "@/lib/turnstile";
import { getTrustedProxyIp } from "@/lib/trusted-proxy-ip";

type CreateFairApplicationBody = {
  participantName?: string;
  city?: string;
  category?: string;
  description?: string;
  productPhotos?: string[];
  videoUrl?: string;
  phone?: string;
  email?: string;
  comment?: string;
  captchaToken?: unknown;
  skipPayment?: boolean;
};

const requiredFields = ["participantName", "city", "category", "description", "phone", "email"] as const;
const urlPattern = /^https?:\/\/[^\s]+$/;

function cleanText(value?: string) {
  return value?.trim() ?? "";
}

function hasValidOptionalUrl(value: string) {
  return !value || urlPattern.test(value);
}

function cleanPhotos(value?: string[]) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map((item) => item.trim()).filter((item) => item && item.length <= 500).slice(0, 10);
}

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  if (process.env.BLIZHNIY_AUTH_MODE === "postgres") {
    return NextResponse.json({ applications: await listStoredFairApplications("published") }, { headers });
  }
  const applications = isSupabaseRestConfigured()
    ? await listStoredFairApplications("published")
    : shouldShowFallbackContent()
      ? listFairApplications().filter((application) => application.status === "published")
      : [];

  return NextResponse.json({ applications }, { headers });
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedRequestUser(request);

  if (!auth) {
    return NextResponse.json({ error: "Войдите или зарегистрируйтесь, чтобы подать заявку" }, { status: 401 });
  }

  const body = (await readLegacyJson(request).catch(() => null)) as CreateFairApplicationBody | null;

  if (!body || typeof body !== "object" || Array.isArray(body) ||
      [body.videoUrl, body.comment].some(value => value != null && typeof value !== "string") ||
      (body.productPhotos != null && (!Array.isArray(body.productPhotos) || body.productPhotos.some(item => typeof item !== "string")))) {
    return NextResponse.json({ error: "Некорректные данные заявки" }, { status: 400 });
  }

  const missingField = requiredFields.find(field => typeof body[field] !== "string" || !cleanText(body[field]));

  if (missingField) {
    return NextResponse.json({ error: "Заполните обязательные поля заявки" }, { status: 400 });
  }

  const participantName = cleanText(body.participantName);
  const city = cleanText(body.city);
  const category = cleanText(body.category);
  const description = cleanText(body.description);
  const phone = cleanText(body.phone);
  const email = cleanText(body.email);
  const videoUrl = cleanText(body.videoUrl);
  const rawPhotos = cleanPhotos(body.productPhotos);
  const photos = validateMediaStoragePathsForUser(rawPhotos, "fair-applications", auth.user.id);

  if (photos.length !== rawPhotos.length) {
    return NextResponse.json({ error: "Некорректные файлы заявки. Загрузите фото заново." }, { status: 400 });
  }

  if (participantName.length < 2 || participantName.length > 120) {
    return NextResponse.json({ error: "Имя участника должно быть от 2 до 120 символов" }, { status: 400 });
  }

  if (description.length < 20 || description.length > 3000) {
    return NextResponse.json({ error: "Описание должно быть от 20 до 3000 символов" }, { status: 400 });
  }

  if (!phone || !validPhone(phone)) {
    return NextResponse.json({ error: "Введите корректный телефон" }, { status: 400 });
  }

  if (!email || !validEmail(email)) {
    return NextResponse.json({ error: "Введите корректный email" }, { status: 400 });
  }

  if (!hasValidOptionalUrl(videoUrl)) {
    return NextResponse.json({ error: "Ссылка на видео должна начинаться с http:// или https://" }, { status: 400 });
  }

  if (body.skipPayment === true && !(await isAdminRequest(request))) {
    return NextResponse.json({ error: "Создать заявку без оплаты может только администратор" }, { status: 403 });
  }

  const captchaVerified = await verifyTurnstileToken(body.captchaToken, getTrustedProxyIp(request.headers));

  if (!captchaVerified) {
    return NextResponse.json({ error: TURNSTILE_ERROR_MESSAGE }, { status: 400 });
  }

  if (body.skipPayment !== true) {
    try {
      validatePaymentCreationPrerequisites({ customerEmail: auth.user.email });
    } catch {
      return NextResponse.json({ error: "Оплата сейчас недоступна. Данные не сохранены. Попробуйте позже." }, { status: 503 });
    }
  }

  const applicationInput = {
    participantName,
    city,
    category,
    description,
    productPhotos: photos,
    videoUrl: videoUrl || undefined,
    phone,
    email,
    comment: cleanText(body.comment) || undefined,
  };
  const application = isSupabaseRestConfigured() ? await createStoredFairApplication({ ...applicationInput, userId: auth.user.id }) : shouldShowFallbackContent() ? createFairApplication(applicationInput) : null;

  if (!application) {
    return NextResponse.json({ error: "Server storage is not configured" }, { status: 503 });
  }

  if (body.skipPayment === true) {
    application.paymentStatus = "succeeded";
    application.status = "published";

    if (isSupabaseRestConfigured()) {
      await markStoredFairApplicationPaid(application.id);
    }

    return NextResponse.json({ application }, { status: 201 });
  }

  try {
    const payment = await createPayment({
      customerEmail: auth.user.email,
      tariffId: "fair-participation",
      targetId: application.id,
      targetType: "fair_application",
      targetTitle: `Заявка на ярмарку: ${application.participantName}`,
      userId: auth.user.id,
    });

    return NextResponse.json({ application, payment }, { status: 201 });
  } catch {
    // A timeout/5xx is an unknown charge result, not proof that payment failed.
    // Keep the saved target and let owner-bound checkout reuse its durable intent.
    return NextResponse.json({
      application,
      paymentError: "Заявка сохранена и ожидает оплаты. Не создавайте её повторно: продолжите оплату сохранённой заявки.",
    }, { status: 201 });
  }
}
