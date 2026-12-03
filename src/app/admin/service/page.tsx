import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isSiteAdmin } from "@/lib/admin";
import { getServiceStats, SERVICE_PERIODS } from "@/lib/service-stats";
import ServiceDashboard from "./ServiceDashboard";

export const dynamic = "force-dynamic";

export default async function ServicePage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login?next=/admin/service");
  if (!(await isSiteAdmin(supabase))) notFound();

  const { days: daysParam } = await searchParams;
  const asked = Number(daysParam);
  const days = (SERVICE_PERIODS as readonly number[]).includes(asked) ? asked : 30;
  const stats = await getServiceStats(supabase, days);

  return (
    <main className="min-h-screen">
      <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6 sm:py-6">
        <Link href="/admin" className="text-sm text-blue-600 underline">
          ← Site admin
        </Link>
        <ServiceDashboard stats={stats} />
      </div>
    </main>
  );
}
