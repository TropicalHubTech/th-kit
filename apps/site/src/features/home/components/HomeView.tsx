import { Halves } from "../../../components/layout/Halves";
import type { Language } from "../../../content/kits";
import { AssistantSection } from "../../assistant/components/AssistantSection";
import { AuthSection } from "../../auth/components/AuthSection";
import { Closing } from "../../closing/components/Closing";
import { DraftsSection } from "../../drafts/components/DraftsSection";
import { KitDirectory } from "../../kits/components/KitDirectory";
import { Opening } from "../../opening/components/Opening";
import { CodeSection } from "../../queue/components/CodeSection";
import { RealtimeSection } from "../../realtime/components/RealtimeSection";
import { SceneDirector } from "../../scene/components/SceneDirector";

/** The sections of the home page, in order. Each one is its own component. */
export function HomeView({ language }: { language: Language }) {
  return (
    <SceneDirector>
      <Opening language={language} />
      <CodeSection language={language} />
      <RealtimeSection language={language} />
      <Halves>
        <AuthSection language={language} />
        <DraftsSection language={language} />
      </Halves>
      <AssistantSection language={language} />
      <KitDirectory language={language} />
      <Closing language={language} />
    </SceneDirector>
  );
}
