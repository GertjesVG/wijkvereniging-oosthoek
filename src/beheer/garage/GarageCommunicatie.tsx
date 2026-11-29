// STUB (B2): wordt bij het samenvoegen vervangen door de Evenementencommunicatie voor Garageverkoop (B4).
export default function GarageCommunicatie({
  eventId,
  mode,
  registrationId,
}: {
  eventId: string;
  mode: "overzicht" | "editor" | "historiek" | "deelnemer";
  registrationId?: number;
}) {
  return (
    <p className="muted" data-event={eventId} data-mode={mode} data-registration={registrationId}>
      Communicatie volgt
    </p>
  );
}
