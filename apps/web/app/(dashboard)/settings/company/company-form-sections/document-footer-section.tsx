"use client";

import { useTranslations } from "next-intl";
import { FormTextarea } from "@/components/ui/form-field";

interface Props {
  defaultDocumentFooter: string;
}

export function DocumentFooterSection({ defaultDocumentFooter }: Props) {
  const t = useTranslations("settings");
  return (
    <section className="rounded-xl border bg-card">
      <div className="border-b px-6 py-4">
        <h2 className="font-semibold">{t("company.documentFooter")}</h2>
      </div>
      <div className="p-6">
        <FormTextarea
          label={t("company.defaultDocumentFooter")}
          hint={t("company.defaultDocumentFooterHint")}
          id="defaultDocumentFooter"
          name="defaultDocumentFooter"
          rows={3}
          maxLength={1000}
          placeholder={t("company.placeholders.documentFooter")}
          defaultValue={defaultDocumentFooter}
        />
      </div>
    </section>
  );
}
