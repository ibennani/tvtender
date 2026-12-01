import { redirect } from "next/navigation";

// The /live web page was a placeholder for an in-browser player; the home page replaces it.
// (Stream URLs under /live/<user>/<pass>/… are separate routes and unaffected.)
export default function LivePage() {
  redirect("/");
}
