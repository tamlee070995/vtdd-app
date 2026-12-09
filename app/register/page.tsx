import { redirect } from "next/navigation";

export default function RegistrationClosed() {
  redirect("/login");
}
