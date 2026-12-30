import { readFile } from "node:fs/promises";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  if (file !== "content.js" && file !== "panel.css")
    return new Response(null, { status: 404 });
  return new Response(
    await readFile(process.cwd() + "/extension/" + file, "utf8"),
    {
      headers: {
        "Content-Type": file === "content.js" ? "text/javascript" : "text/css",
      },
    },
  );
}
