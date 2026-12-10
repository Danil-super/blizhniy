"use client";

import { useEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { Building2, IdCard, UserRound } from "lucide-react";
import { Field } from "@/components/FormPanel";
import type { VacancyEmployerDefaults, VacancyEmployerPrefill } from "@/lib/vacancy-employer-defaults";
import type { VacancyEmployerType as EmployerType } from "@/lib/vacancy-requisites";

export function useVacancyStepFocus(step: 1 | 2) {
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);

  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    const target = heading.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() => {
      if (target.ownerDocument.activeElement === target) {
        target.scrollIntoView({ block: "start", behavior: "instant" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [step]);

  return heading;
}

export function VacancyEmployerField({profileValue,...props}: ComponentProps<typeof Field> & {profileValue?:string}) {
  const [edited,setEdited]=useState(false);
  return <Field {...props} value={edited ? undefined : profileValue} onInput={()=>setEdited(true)}/>;
}

const employerTypes: Array<{ description: string; id: EmployerType; icon: typeof Building2; label: string }> = [
  {
    description: "Юрлицо, кафе, магазин, сервис или компания.",
    id: "organization",
    icon: Building2,
    label: "Организация",
  },
  {
    description: "Индивидуальный предприниматель.",
    id: "ip",
    icon: IdCard,
    label: "ИП",
  },
  {
    description: "Частный работодатель без ИНН организации.",
    id: "person",
    icon: UserRound,
    label: "Частное лицо",
  },
];

function EmployerTypeButton({
  active,
  onClick,
  option,
}: {
  active: boolean;
  onClick: () => void;
  option: (typeof employerTypes)[number];
}) {
  const Icon = option.icon;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`grid min-h-[4.35rem] min-w-0 rounded-xl border p-2.5 text-left transition sm:min-h-[5.25rem] sm:p-3 ${
        active ? "border-[#0875d1] bg-blue-50 text-[#060b27] ring-2 ring-blue-100" : "border-slate-200 bg-white text-slate-700 hover:border-blue-200"
      }`}
      aria-pressed={active}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg sm:h-8 sm:w-8 ${active ? "bg-[#0875d1] text-white" : "bg-slate-50 text-[#0875d1]"}`}>
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 text-sm font-bold">{option.label}</span>
      </span>
      <span className="mt-1.5 text-xs font-semibold leading-4 text-slate-500 sm:mt-2 sm:leading-5">{option.description}</span>
    </button>
  );
}

function SelectedEmployerSummary({ employerType, onChange }: { employerType: EmployerType; onChange: () => void }) {
  const option = employerTypes.find((item) => item.id === employerType) ?? employerTypes[0];
  const Icon = option.icon;

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-blue-100 bg-blue-50 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0875d1] text-white">
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0">
          <span className="block text-xs font-bold uppercase text-blue-700">Кто размещает</span>
          <span className="mt-0.5 block text-base font-bold text-[#060b27]">{option.label}</span>
        </span>
      </div>
      <button
        type="button"
        onClick={onChange}
        className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-white px-4 text-sm font-bold text-[#0875d1] transition hover:border-[#0875d1]"
      >
        Изменить
      </button>
    </div>
  );
}

function normalizeEmployerType(value?: string): EmployerType | "" {
  if (value === "private") {
    return "person";
  }

  return value === "organization" || value === "ip" || value === "person" ? value : "";
}

export function VacancyEmployerFields({
  children,
  defaults,
  prefill,
  preferred,
  saveOrganization,
}: {
  children: ReactNode;
  defaults?: VacancyEmployerDefaults;
  prefill?: VacancyEmployerPrefill;
  preferred?: EmployerType;
  saveOrganization?: ReactNode;
}) {
  const initialEmployerType = normalizeEmployerType(defaults?.employerType);
  const [selectedEmployerType, setEmployerType] = useState<EmployerType | "">(initialEmployerType);
  const [step, setStep] = useState<1 | 2>(initialEmployerType ? 2 : 1);
  const stepHeading = useVacancyStepFocus(step);
  const employerType = selectedEmployerType || preferred || "";
  const isPrivatePerson = employerType === "person";
  const saved = employerType ? prefill?.[employerType] : undefined;
  const canContinue = Boolean(employerType);

  return (
    <>
      {step === 1 ? (
        <section className="vacancy-employer-step grid gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 sm:gap-3 sm:p-4">
          <div>
            <p className="text-xs font-bold uppercase text-[#0875d1]">Шаг 1 из 2</p>
            <h2 ref={stepHeading} tabIndex={-1} className="mt-1 scroll-mt-24 text-lg font-bold leading-tight text-[#060b27] sm:text-xl">Кто размещает вакансию?</h2>
            <p className="mt-1 max-w-3xl text-sm leading-5 text-slate-600 sm:leading-6">
              Сначала выберите тип работодателя. Потом откроются только нужные поля для проверки и связи.
            </p>
          </div>

          <div className="grid gap-2 md:grid-cols-3">
            {employerTypes.map((option) => (
              <EmployerTypeButton key={option.id} option={option} active={employerType === option.id} onClick={() => setEmployerType(option.id)} />
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-5 text-slate-500">Эти данные нужны для проверки работодателя и доверия соискателей.</p>
            <button
              type="button"
              disabled={!canContinue}
              onClick={() => setStep(2)}
              className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-[#0875d1] px-5 text-sm font-bold text-white transition hover:bg-[#0664b3] disabled:cursor-not-allowed disabled:bg-slate-300 sm:h-11 sm:w-auto"
            >
              Продолжить
            </button>
          </div>
        </section>
      ) : null}

      {step === 2 && employerType ? (
        <>
          <SelectedEmployerSummary employerType={employerType} onChange={() => setStep(1)} />
          <input type="hidden" name="employerType" value={employerType} />

          <section className="vacancy-employer-step grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 sm:p-4">
            <div>
              <p className="text-xs font-bold uppercase text-[#0875d1]">Шаг 2 из 2</p>
              <h2 ref={stepHeading} tabIndex={-1} className="mt-1 scroll-mt-24 text-base font-bold text-[#060b27] sm:text-lg">Данные работодателя</h2>
              <p className="mt-1 text-xs leading-5 text-slate-600 sm:text-sm sm:leading-6">
                {isPrivatePerson
                  ? "Для частного работодателя достаточно имени и телефона. Контакты не показываются публично. Документы здесь не запрашиваем."
                  : "ИНН заполняют только организации и ИП. В публичной карточке будет показана информация о работодателе. Контакты не показываются публично."}
              </p>
            </div>

            {isPrivatePerson ? (
              <div className="vacancy-fields-grid">
                <VacancyEmployerField name="organization" label="Имя" defaultValue={defaults?.organization} profileValue={saved?.organization} placeholder="Иван" minLength={2} maxLength={60} pattern="[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё\\s.'’\\-]{1,59}" title="Введите имя буквами, без цифр и лишних символов." required />
                <VacancyEmployerField name="phone" label="Телефон" defaultValue={defaults?.phone} profileValue={saved?.phone} placeholder="+7..." required />
                {defaults && <Field name="messengerUrl" label="WhatsApp / Telegram" defaultValue={defaults.messengerUrl} placeholder="@username или ссылка" />}
              </div>
            ) : (
              <div className="vacancy-fields-grid">
                <VacancyEmployerField
                  name="organization"
                  label={employerType === "ip" ? "ФИО ИП" : "Название организации"}
                  placeholder={employerType === "ip" ? "Иванов Иван Иванович" : "ООО РемДом"}
                  defaultValue={defaults?.organization}
                  profileValue={saved?.organization}
                  minLength={2}
                  maxLength={120}
                  required
                />
                <VacancyEmployerField key={`inn-${employerType}`} name="inn" label="ИНН" defaultValue={defaults?.inn} profileValue={saved?.inn} placeholder={employerType === "ip" ? "12 цифр" : "10 цифр"} inputMode="numeric" pattern={employerType === "ip" ? "\\d{12}" : "\\d{10}"} maxLength={employerType === "ip" ? 12 : 10} required />
                <VacancyEmployerField
                  key={`reg-${employerType}`}
                  name={employerType === "ip" ? "ogrnip" : "ogrn"}
                  label={employerType === "ip" ? "ОГРНИП при наличии" : "ОГРН при наличии"}
                  placeholder={employerType === "ip" ? "15 цифр" : "13 цифр"}
                  defaultValue={employerType === "ip" ? defaults?.ogrnip : defaults?.ogrn}
                  profileValue={employerType === "ip" ? saved?.ogrnip : saved?.ogrn}
                  inputMode="numeric"
                  pattern={employerType === "ip" ? "\\d{15}" : "\\d{13}"}
                  maxLength={employerType === "ip" ? 15 : 13}
                />
                <VacancyEmployerField name="contactPerson" label="Контактное лицо" defaultValue={defaults?.contactPerson} profileValue={saved?.contactPerson} placeholder="Наталья, HR" minLength={2} maxLength={80} required />
                <VacancyEmployerField name="phone" label="Телефон" defaultValue={defaults?.phone} profileValue={saved?.phone} placeholder="+7..." required />
                <VacancyEmployerField name="emailOrMessenger" label={defaults ? "Email / мессенджер" : "Email"} type={defaults ? "text" : "email"} defaultValue={defaults?.email || defaults?.messengerUrl} profileValue={saved?.email} placeholder={defaults ? "hr@example.ru, @username или ссылка" : "hr@example.ru"} required />
                {employerType === "ip" && !saved?.website && !defaults?.website ? null : (
                  <VacancyEmployerField name="website" label="Сайт / соцсеть" defaultValue={defaults?.website} profileValue={saved?.website} placeholder="https://... или @username" maxLength={500} />
                )}
              </div>
            )}
            {!isPrivatePerson&&saveOrganization}
          </section>

          <div className="grid gap-3 sm:gap-3.5">{children}</div>
        </>
      ) : null}
    </>
  );
}
