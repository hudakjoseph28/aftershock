export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    ok: true,
    value: {
      status: "ok",
      contractVersion: "1.2.0",
      readOnly: true,
    },
  });
}
