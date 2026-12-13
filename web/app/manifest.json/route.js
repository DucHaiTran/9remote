import manifest from "@/shared/constants/pwaManifest.json";
import { APP_NAME, variantIcon } from "@/shared/constants/appName";

export const dynamic = "force-static";

export function GET() {
  const icons = manifest.icons.map((icon) => ({ ...icon, src: variantIcon(icon.src) }));
  return Response.json({ name: APP_NAME, short_name: APP_NAME, ...manifest, icons });
}
