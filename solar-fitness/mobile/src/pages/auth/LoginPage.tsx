import { useState } from "react";
import { IonButton, IonContent, IonPage, IonSpinner } from "@ionic/react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link, useNavigate } from "react-router-dom";
import { AdminNotSupportedError, login } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/fetchClient";
import { ROLE_LANDING } from "@/lib/auth/session";
import { getServerAddress } from "@/lib/server/serverAddress";
import { ServerAddressCard } from "@/components/ServerAddressCard";
import { TextField } from "@/components/ui/TextField";

const schema = z.object({
  email: z.string().email("Enter a valid email address."),
  password: z.string().min(6, "Password must be at least 6 characters."),
});
type FormValues = z.infer<typeof schema>;

export default function LoginPage() {
  const navigate = useNavigate();
  const [hasServer, setHasServer] = useState(() => getServerAddress() !== null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { control, handleSubmit } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    setFormError(null);
    try {
      const session = await login(values.email, values.password);
      // replace, not push: Back from the home screen must not return to sign-in.
      navigate(ROLE_LANDING[session.role], { replace: true });
    } catch (error) {
      setFormError(
        error instanceof AdminNotSupportedError || error instanceof ApiError
          ? error.message
          : "Could not sign in. Check your connection and try again."
      );
      setSubmitting(false);
    }
  });

  return (
    <IonPage>
      <IonContent fullscreen>
        <div className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-5 px-5 py-8">
          <header>
            <h1 className="text-2xl font-semibold text-ink">Solar-Lead</h1>
            <p className="mt-1 text-sm text-ink-soft">Sign in as a customer or a vendor.</p>
          </header>

          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <TextField control={control} name="email" label="Email" type="email" autocomplete="email" inputMode="email" />
            <TextField
              control={control}
              name="password"
              label="Password"
              type="password"
              autocomplete="current-password"
              passwordToggle
            />
            {formError && (
              <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>
                {formError}
              </p>
            )}
            <IonButton type="submit" expand="block" disabled={submitting || !hasServer}>
              {submitting ? <IonSpinner name="dots" /> : "Sign in"}
            </IonButton>
            {!hasServer && <p className="text-xs text-ink-soft">Set the server address below first.</p>}
          </form>

          <p className="text-center text-sm text-ink-soft">
            New customer?{" "}
            <Link to="/signup" className="font-medium text-brand">
              Create an account
            </Link>
          </p>

          <ServerAddressCard onChanged={(address) => setHasServer(address !== null)} />
        </div>
      </IonContent>
    </IonPage>
  );
}
