import { env } from "cloudflare:workers";
import { EmailIntakeSignInForm } from "@/components/email-intake-sign-in-form";
import type { SupabaseBrowserConfig } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

function getSupabaseBrowserConfig(): SupabaseBrowserConfig | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = (
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_PUBLISHABLE_KEY
  )?.trim();

  return url && publishableKey ? { url, publishableKey } : null;
}

export default function EmailIntakeSignInPage() {
  return (
    <div className="page-stack email-intake-page">
      <div className="page-header">
        <div>
          <p className="eyebrow">Email Intake · Sign in</p>
          <h1>Sign in to manage your inbound address</h1>
          <p>Enter your email address and we&apos;ll send you a one-time sign-in link.</p>
        </div>
      </div>
      <section className="panel">
        <EmailIntakeSignInForm supabaseConfig={getSupabaseBrowserConfig()} />
      </section>
    </div>
  );
}
