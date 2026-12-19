import LoginForm from "./form";
import {getSessionUser} from "@/lib/auth";
import {redirect} from "next/navigation";
export const runtime="nodejs";export const dynamic="force-dynamic";
export default async function Login({ searchParams }: { searchParams?: Promise<{ id?: string; export?: string }> }){
  const sp = searchParams ? await searchParams : {};
  const exportId=sp?.export;
  const downloadPath=typeof exportId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(exportId)
    ? `/api/aslung-exports?id=${exportId}` : undefined;
  if(await getSessionUser()) {
    if(downloadPath)redirect(downloadPath);
    if (sp?.id) redirect(`/?id=${encodeURIComponent(sp.id)}`);
    redirect("/");
  }

  return <LoginForm downloadPath={downloadPath}/>;
}
