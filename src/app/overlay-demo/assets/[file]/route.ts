import { readFile } from "node:fs/promises";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  if (
    ![
      "client.js",
      "fixtures.js",
      "bridge.js",
      "content.js",
      "panel.css",
    ].includes(file)
  )
    return new Response(null, { status: 404 });
  return new Response(
    await readFile(process.cwd() + "/extension/" + file, "utf8"),
    {
      headers: {
        "Content-Type": file.endsWith(".js") ? "text/javascript" : "text/css",
      },
    },
  );
}
