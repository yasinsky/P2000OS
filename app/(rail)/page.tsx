import { redirect } from "next/navigation";

// The rail is the app: the root opens its first view.
export default function Home() {
  redirect("/dataset");
}
