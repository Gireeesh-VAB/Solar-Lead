import { useState } from "react";
import { IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonPage, IonSpinner, IonToolbar } from "@ionic/react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate } from "react-router-dom";
import { signup } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/fetchClient";
import { ROLE_LANDING } from "@/lib/auth/session";
import { getServerAddress } from "@/lib/server/serverAddress";
import { requiredIndianPhone, sanitizePhoneInput } from "@/lib/validation/phone";
import { TextField } from "@/components/ui/TextField";

const schema = z.object({
  name: z.string().min(2, "Enter your name."),
  email: z.string().email("Enter a valid email address."),
  phone: requiredIndianPhone,
  // Matches the backend's minimum password length.
  password: z.string().min(8, "Password must be at least 8 characters."),
});
type FormValues = z.infer<typeof schema>;

export default function SignupPage() {
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const hasServer = getServerAddress() !== null;
  const { control, handleSubmit } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", email: "", phone: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    setFormError(null);
    try {
      const session = await signup(values);
      navigate(ROLE_LANDING[session.role], { replace: true });
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : "Could not create the account. Try again.");
      setSubmitting(false);
    }
  });

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/login" />
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen>
        <div className="mx-auto max-w-md space-y-5 px-5 py-4">
          <header>
            <h1 className="text-2xl font-semibold text-ink">Create your account</h1>
            <p className="mt-1 text-sm text-ink-soft">Check whether your roof suits solar, then talk to a vendor.</p>
          </header>
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <TextField control={control} name="name" label="Full name" autocomplete="name" />
            <TextField control={control} name="email" label="Email" type="email" autocomplete="email" inputMode="email" />
            <TextField
              control={control}
              name="phone"
              label="Mobile number"
              type="tel"
              autocomplete="tel"
              inputMode="numeric"
              transform={sanitizePhoneInput}
            />
            <TextField
              control={control}
              name="password"
              label="Password"
              type="password"
              autocomplete="new-password"
              passwordToggle
            />
            {formError && (
              <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>
                {formError}
              </p>
            )}
            <IonButton type="submit" expand="block" disabled={submitting || !hasServer}>
              {submitting ? <IonSpinner name="dots" /> : "Create account"}
            </IonButton>
            {!hasServer && <p className="text-xs text-ink-soft">Set the server address on the sign-in screen first.</p>}
          </form>
        </div>
      </IonContent>
    </IonPage>
  );
}
