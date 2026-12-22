import type { Language } from "../../../content/kits";
import { KitDirectory } from "../../kits/components/KitDirectory";
import { Closing } from "./Closing";
import { Opening } from "./Opening";

/** The sections of the home page, in order. Each one is its own component. */
export function HomeView({ language }: { language: Language }) {
  return (
    <>
      <Opening language={language} />
      <KitDirectory language={language} />
      <Closing language={language} />
    </>
  );
}
