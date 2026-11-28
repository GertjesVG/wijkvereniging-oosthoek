// De online inschrijving van het evenementjaar dat de website toont (Sinterklaasbeheer, migratie 0016). Een jaar zonder
// online inschrijving, een jaar zonder datum of geen database: de vaste inschrijving uit evenementen.ts (2026).
import { useMemo } from "react";
import { useEventInfo } from "../evenement/useFase";
import { registrationFor, sinterklaasRegistration, type RegistrationEvent } from "./evenementen";

export function useActiveRegistration(): RegistrationEvent {
  const { registrationId, year, date } = useEventInfo();
  return useMemo(
    () => (registrationId ? registrationFor(year, date) : null) ?? sinterklaasRegistration,
    [registrationId, year, date],
  );
}
