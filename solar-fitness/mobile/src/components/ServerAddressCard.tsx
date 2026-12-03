import { useState } from "react";
import { IonButton, IonIcon, IonInput, IonSpinner } from "@ionic/react";
import { checkmarkCircleOutline, closeCircleOutline, serverOutline } from "ionicons/icons";
import {
  getServerAddress,
  normalizeServerAddress,
  setServerAddress,
  testServerAddress,
} from "@/lib/server/serverAddress";

/**
 * Where the app finds the Solar-Lead server. There is no built-in address:
 * it is typed here, checked with the server's /health, and remembered.
 */
export function ServerAddressCard({ onChanged }: { onChanged?: (address: string | null) => void }) {
  const [saved, setSaved] = useState<string | null>(() => getServerAddress());
  const [editing, setEditing] = useState(saved === null);
  const [text, setText] = useState(saved ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const save = async () => {
    const parsed = normalizeServerAddress(text);
    if (!parsed.ok) {
      setResult({ ok: false, message: parsed.error });
      return;
    }
    setBusy(true);
    setResult(null);
    const check = await testServerAddress(parsed.url);
    setBusy(false);
    setResult(check);
    if (check.ok) {
      setServerAddress(parsed.url);
      setSaved(parsed.url);
      setText(parsed.url);
      setEditing(false);
      onChanged?.(parsed.url);
    }
  };

  return (
    <section className="rounded-[var(--radius-app)] border border-line bg-surface p-3" aria-label="Server address">
      <div className="flex items-center gap-2">
        <IonIcon icon={serverOutline} className="text-ink-faint" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-faint">Server</p>
          <p className="truncate text-sm text-ink">{saved ?? "Not set"}</p>
        </div>
        {!editing && (
          <IonButton size="small" fill="clear" onClick={() => setEditing(true)}>
            Change
          </IonButton>
        )}
      </div>

      {editing && (
        <div className="mt-3 space-y-2">
          <IonInput
            label="Server address"
            labelPlacement="floating"
            fill="outline"
            type="url"
            inputmode="url"
            placeholder="https://your-server.example.com"
            value={text}
            onIonInput={(event) => setText(String(event.detail.value ?? ""))}
          />
          <div className="flex items-center gap-2">
            <IonButton size="small" onClick={() => void save()} disabled={busy}>
              {busy ? <IonSpinner name="dots" /> : "Test and save"}
            </IonButton>
            {saved && (
              <IonButton
                size="small"
                fill="clear"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setText(saved);
                  setResult(null);
                }}
              >
                Cancel
              </IonButton>
            )}
          </div>
        </div>
      )}

      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className="mt-2 flex items-start gap-1.5 text-xs"
          style={{ color: result.ok ? "var(--good)" : "var(--bad)" }}
        >
          <IonIcon icon={result.ok ? checkmarkCircleOutline : closeCircleOutline} aria-hidden="true" />
          <span>{result.message}</span>
        </p>
      )}
    </section>
  );
}
