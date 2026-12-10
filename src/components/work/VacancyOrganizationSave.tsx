"use client";

import {useEffect, useRef, useState} from 'react';
import {productionProfile} from '@/lib/client-postgres-profile';
import type {CabinetProfile} from '@/lib/cabinet-profile';
import {normalizeProfilePhone} from '@/lib/phone-verification-contract';
import {checkVacancyEmployer} from '@/lib/vacancy-checkout-validation';
import {readVacancyEmployerFormData} from '@/lib/work-publication-form-data';
import {draftButton} from '@/components/listings/PrivateDraftEditor';

const sharedFields = [
  'organizationName', 'organizationInn', 'organizationOgrn', 'organizationWebsite',
  'organizationContactPerson', 'organizationPhone', 'organizationEmail',
] as const;

export function VacancyOrganizationSave({owner, profile, onSaved}: {
  owner: string;
  profile: CabinetProfile;
  onSaved: (snapshot: {profile: CabinetProfile; revision: string | null}) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{message: string; error?: true} | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function save(form: HTMLFormElement | null) {
    if (!form || pending.current) return;
    const controller = new AbortController();
    const {signal} = controller;
    pending.current = controller;
    setBusy(true);
    setStatus(null);
    try {
      const employer = readVacancyEmployerFormData(new FormData(form));
      if (employer.employerType === 'person') return;
      const [issue] = checkVacancyEmployer(employer);
      if (issue) throw new Error(issue);

      const patch = {
        organizationName: employer.organization ?? '',
        organizationInn: employer.inn,
        organizationOgrn: employer.employerType === 'ip' ? employer.ogrnip : employer.ogrn,
        organizationWebsite: employer.website ?? '',
        organizationContactPerson: employer.contactPerson ?? '',
        organizationPhone: normalizeProfilePhone(employer.contactPhone ?? '') ?? '',
        organizationEmail: employer.email ?? '',
      };

      const current = await productionProfile.read(owner, {signal});
      if (signal.aborted) return;
      if (sharedFields.every(field => current.profile[field] === patch[field])) {
        onSaved(current);
        setStatus({message: 'Эти реквизиты уже сохранены в профиле.'});
        return;
      }
      if (sharedFields.some(field => current.profile[field] !== profile[field])) {
        throw new Error('Реквизиты изменились в другой вкладке. Сверьте их в профиле организации. Данные вакансии остались в форме.');
      }
      if (current.profile.organizationInn && current.profile.organizationInn !== patch.organizationInn) {
        throw new Error('В профиле сохранён другой ИНН. Для смены организации откройте профиль организации.');
      }

      const saved = await productionProfile.write(owner, {...current.profile, ...patch}, current.revision, {signal});
      if (signal.aborted) return;
      onSaved(saved);
      setStatus({message: 'Реквизиты и рабочие контакты сохранены для следующих вакансий.'});
    } catch (error) {
      if (!signal.aborted) {
        setStatus({message: error instanceof Error ? error.message : 'Не удалось сохранить реквизиты.', error: true});
      }
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return <div className="min-w-0">
    <button type="button" className={draftButton} disabled={busy} onClick={event => void save(event.currentTarget.form)}>
      {busy ? 'Сохраняем профиль…' : 'Сохранить реквизиты в профиль'}
    </button>
    {status && <p role={status.error ? 'alert' : 'status'} className={`mt-2 text-sm ${status.error ? 'text-rose-700' : 'text-slate-600'}`}>
      {status.message}
    </p>}
  </div>;
}
