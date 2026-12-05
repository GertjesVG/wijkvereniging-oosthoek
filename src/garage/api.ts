// Afspraken tussen website/beheer en de server voor de Garageverkoop en de beheeraccounts (server/garage.ts,
// server/garage-publiek.ts, server/toegang.ts). Alleen types, geen code. Tijdstippen in UTC (toISOString); invoervelden
// voor datum en uur in Belgische tijd ("2027-05-01T00:00", zoals de Sinterklaasperiode).
import type { Parity } from "./wijk.ts";

// ---------- Toegang ----------

export type AdminRole = "hoofdbeheerder" | "garage_beheerder" | "alleen_lezen";

export type AdminRights = {
  // Persoonsgegevens van de andere wijk(en) zien (nooit voor alleen_lezen). Geeft op zichzelf geen export.
  alle_wijken_lezen?: boolean;
  // Persoonsgegevens van de andere wijk(en) exporteren; werkt alleen samen met alle_wijken_lezen.
  alle_wijken_exporteren?: boolean;
  // Alle deelnemers samen mailen (gezamenlijke communicatie).
  gezamenlijke_communicatie?: boolean;
  // Toegekende Garageverkoopjaren ("garageverkoop-2027"). Leeg of weg = GEEN jaar (sinds 04-12-2026).
  events?: string[];
  // Uitdrukkelijk alle jaren, ook toekomstige edities. Nooit standaard.
  alle_jaren?: boolean;
};

// GET /api/beheer/ik: wie is aangemeld (bepaalt het menu; de server controleert elke aanvraag zelf).
export type AdminMe = {
  // null = aangemeld met het verenigingswachtwoord.
  id: number | null;
  name: string;
  email: string | null;
  role: AdminRole;
  associationId: string | null;
  associationName: string | null;
  rights: AdminRights;
  legacy: boolean;
};

export type AdminUser = {
  id: number;
  name: string;
  email: string;
  role: AdminRole;
  associationId: string | null;
  rights: AdminRights;
  active: boolean;
  // Heeft al een persoonlijk wachtwoord (uitnodiging gebruikt).
  activated: boolean;
  createdAt: string;
  activatedAt: string | null;
  lastLoginAt: string | null;
  deactivatedAt: string | null;
  // Openstaande uitnodiging (nog niet gebruikt en niet vervallen); de code zelf staat nergens.
  inviteExpiresAt: string | null;
  // Laatste uitnodigingsmail (migratie 0023); null = nog nooit een uitnodiging per mail.
  inviteMail: { status: InviteMailStatus; createdAt: string; at: string | null; error: string | null } | null;
};

// wachtend → in_verwerking → aanvaard (Gmail nam ze aan) of mislukt; onzeker = geen terugmelding van het script;
// geannuleerd = vervangen door een nieuwe uitnodiging, account gedeactiveerd of code al gebruikt/vervallen.
export type InviteMailStatus = "wachtend" | "in_verwerking" | "aanvaard" | "mislukt" | "onzeker" | "geannuleerd";

export type AdminUsersOverview = { users: AdminUser[]; settings: { legacyLogin: boolean } };

// Antwoord op aanmaken of opnieuw uitnodigen: de code staat alleen in dit antwoord, één keer (en versleuteld in de
// mailwachtrij tot het script de mail ophaalt). mail: "wachtrij" = de uitnodigingsmail vertrekt automatisch;
// "niet_ingesteld" = geen mailkoppeling (of migratie 0023 ontbreekt): alleen handmatig bezorgen.
export type InviteResult = { user: AdminUser; code: string; expiresAt: string; link: string; mail: "wachtrij" | "niet_ingesteld" };

// POST /api/beheer/activeren: het persoonlijke wachtwoord, één keer getoond.
export type ActivationResult = { name: string; email: string; password: string };

export type AuditEntry = {
  id: number;
  at: string;
  // null = verenigingswachtwoord of een bezoeker (intrekken van de publicatie).
  userId: number | null;
  userName: string | null;
  action: string;
  target: string | null;
  eventId: string | null;
  associationId: string | null;
};

// ---------- Wijken en straten ----------

export type Association = {
  id: string;
  name: string;
  legalName: string | null;
  enterpriseNumber: string | null;
  prefix: string;
  color: string | null;
  // Adres van het logo (openbaar) of null.
  logo: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  website: string | null;
  address: string | null;
  active: boolean;
  sort: number;
};

export type StreetSource = "gemeente-beerse-2017" | "beheer";

export type AdminStreetRule = {
  id: number;
  associationId: string;
  street: string;
  postcode: string;
  parity: Parity;
  from: number | null;
  to: number | null;
  source: StreetSource;
  note: string | null;
  updatedAt: string;
  updatedBy: string | null;
};

// GET /api/beheer/garage/straten/test?straat=…&huisnummer=…[&jaar=…]
export type AssociationTest = { associationId: string | null; street: string | null; matches: number; reason: string | null };

// ---------- Evenementen ----------

export type GarageEventStatus = "concept" | "gepland" | "afgesloten";

export type GarageTexts = Partial<Record<"bezoekersinfo" | "verkopersinfo" | "praktisch" | "contact" | "sponsors", string>>;

export type GarageNumbering = { pattern: string; digits: number };

export type GarageEvent = {
  id: string;
  year: number;
  title: string;
  // "2027-05-01" of null (= "Datum volgt").
  eventDate: string | null;
  // "09:00" of null.
  startTime: string | null;
  endTime: string | null;
  period: { opensAt: string; closesAt: string } | null;
  mapPublishAt: string | null;
  // Moment waarop de flyer vanzelf openbaar wordt (naast handmatig publiceren); null = alleen handmatig.
  flyerPublishAt: string | null;
  // De datum is door de hoofdbeheerder bevestigd. Zolang dit false is (een voorlopige datum), kan het jaar niet op "gepland"
  // (= openbaar) en maakt de flyer alleen een ontwerp met watermerk.
  dateConfirmed: boolean;
  status: GarageEventStatus;
  autoOpen: boolean;
  autoClose: boolean;
  priceText: string | null;
  conditions: { text: string; version: string } | null;
  addressNotice: { text: string; version: string } | null;
  texts: GarageTexts;
  numbering: GarageNumbering;
  // Bevestigingsmail: standaard uit tot Gert toestemming geeft (in B1 nooit aan te zetten).
  confirmMail: boolean;
  mapPublishedAt: string | null;
  flyerPublishedAt: string | null;
  // Is de kaart nu openbaar (gepland + gepubliceerd of publicatiemoment voorbij)?
  mapPublic: boolean;
  // Mag de flyer nu openbaar gedownload worden (gepland + gepubliceerd of publicatiemoment voorbij)?
  flyerPublic: boolean;
  // Wat een bezoeker nu ziet bij "Inschrijven".
  registration: GarageRegistrationState;
  associations: { id: string; active: boolean }[];
  createdAt: string;
  updatedAt: string;
};

// open = inschrijven kan; upcoming = periode nog niet begonnen; closed = dicht of nog niet volledig ingesteld.
export type GarageRegistrationState = "open" | "upcoming" | "closed";

// ---------- Inschrijvingen en locaties ----------

export type GarageStatus = "nieuw" | "te_controleren" | "goedgekeurd" | "bevestigd" | "geannuleerd";
export type GarageSource = "website" | "qr" | "handmatig";
// Herkomst in detail (garage_registrations.source_detail): alleen deze waarden komen van het openbare formulier.
export type GarageSourceDetail = "link";

// Positie van het verkoopadres van een inschrijving (alleen in het beheer; nooit openbaar).
export type GarageGeo = {
  // null = nog niet gecontroleerd.
  status: GeoStatus | null;
  lat: number | null;
  lon: number | null;
  detail: string | null;
  checkedAt: string | null;
};

// Status van de automatische bevestigingsmail van een inschrijving, uit de bestaande mailtabellen. "geen" = er is voor
// deze inschrijving geen bevestiging gepland (de automatische bevestiging stond uit toen ze inschreef).
export type GarageMailState = "geen" | "wachtend" | "in_verwerking" | "aanvaard" | "mislukt" | "onzeker" | "overgeslagen";
export type GarageMailStatus = { state: GarageMailState; at: string | null; reason: string | null };

export type GarageRegistration = {
  id: number;
  eventId: string;
  reference: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  associationId: string | null;
  street: string;
  houseNumber: string;
  box: string | null;
  // Alleen ingevuld als de verkoop op een ander adres is dan het woonadres.
  sale: { street: string; houseNumber: string; box: string | null } | null;
  categories: string[];
  participantNote: string | null;
  internalNote: string | null;
  status: GarageStatus;
  // false = "Niet publiek" (staat niet op kaart of flyer).
  publish: boolean;
  conditionsAck: { version: string; at: string } | null;
  addressNoticeAck: { version: string; at: string } | null;
  publicationWithdrawnAt: string | null;
  source: GarageSource;
  sourceDetail: string | null;
  // Moment van het aanvinken van de privacyverklaring (openbaar formulier); null = handmatig of van vóór migratie 0025.
  privacyAckAt?: string | null;
  location: { id: number; label: string } | null;
  // Waarom de wijk niet zeker is (opnieuw berekend uit het verkoopadres); null = zeker of al gekozen.
  associationReason: string | null;
  // Positie van het verkoopadres (ook voor nog niet goedgekeurde inschrijvingen).
  geo: GarageGeo;
  // Nummers van andere niet-geannuleerde inschrijvingen op hetzelfde verkoopadres (alleen signaal, nooit automatisch verwijderd).
  duplicates: string[];
  // Status van de automatische bevestigingsmail; null = onbekend of niet beschikbaar.
  mail: GarageMailStatus | null;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  // Moment waarop de persoonsgegevens gewist zijn (naam, e-mail, telefoon, adressen en opmerkingen zijn dan weg); anders null.
  erasedAt: string | null;
};

// Uitkomst van "Persoonsgegevens wissen": aantallen, nooit gegevens.
export type GarageErasure = { registrations: number; mails: number; exclusions: number; locations: number };

export type GeoStatus = "gevonden" | "niet_gevonden" | "handmatig";

export type GarageLocation = {
  id: number;
  associationId: string;
  label: string;
  street: string;
  houseNumber: string;
  box: string | null;
  lat: number | null;
  lon: number | null;
  // null = nog niet opgezocht.
  geoStatus: GeoStatus | null;
  geoDetail: string | null;
  // Nu op de openbare kaart.
  public: boolean;
  firstPublishedAt: string | null;
  // Aantal goedgekeurde of bevestigde inschrijvingen op dit adres (geen namen).
  approved: number;
};

// Deelnemerslijst voor bevoegden (GET .../deelnemerslijst): zelfde rechten als de export; de server beslist wie wat krijgt.
export type GarageParticipantRow = {
  reference: string;
  name: string;
  email: string;
  phone: string | null;
  saleAddress: string;
  association: string;
  status: GarageStatus;
  locationLabel: string | null;
  publish: boolean;
};
export type GarageParticipantList = {
  eventId: string;
  year: number;
  title: string;
  // Ontwerp: datum niet bevestigd of jaar niet gepland.
  draft: boolean;
  generatedAt: string;
  // Korte vingerafdruk van de lijst (zelfde gegevens = zelfde versie).
  version: string;
  // Wijknamen die in de lijst zitten, in volgorde.
  associations: string[];
  rows: GarageParticipantRow[];
};

// Beheer → kaart: volle locaties van de wijken die de gebruiker mag zien; van de andere wijken alleen wat openbaar is.
export type GarageAdminMap = { locations: GarageLocation[]; others: PublicMapLocation[] };

export type GarageDashboard = {
  eventId: string;
  associations: {
    id: string;
    name: string;
    active: boolean;
    byStatus: Record<GarageStatus, number>;
    locations: number;
    publicLocations: number;
    withoutPosition: number;
    notPublic: number;
    withdrawn: number;
    // Mails aan de deelnemers van deze wijk voor dit jaar (de laatste per inschrijving), alleen aantallen:
    // verzonden = aanvaard door Gmail, wachtend = wachtend of bezig, mislukt, onzeker (niet blind opnieuw versturen).
    mail: { sent: number; waiting: number; failed: number; uncertain: number };
  }[];
  // Inschrijvingen waarvan de wijk nog gekozen moet worden.
  unassigned: number;
  total: number;
};

// Antwoord van het opzoeken (per keer hooguit 8 adressen).
export type GeocodeResult = { checked: number; failed: number; remaining: number };

// ---------- Openbaar ----------

export type PublicGarage = {
  // null = geen gepland evenement: de website toont "Datum volgt".
  year: number | null;
  id: string | null;
  title: string | null;
  eventDate: string | null;
  startTime: string | null;
  endTime: string | null;
  registration: GarageRegistrationState;
  period: { opensAt: string; closesAt: string } | null;
  associations: { id: string; name: string; color: string | null; logo: string | null }[];
  texts: GarageTexts;
  priceText: string | null;
  conditions: { text: string; version: string } | null;
  addressNotice: { text: string; version: string } | null;
  // Aantal locaties met een goedgekeurde of bevestigde inschrijving.
  confirmedLocations: number;
  mapPublic: boolean;
  // De flyer mag op de website gedownload worden (beheer: flyer gepubliceerd).
  flyerPublished: boolean;
  // Alleen als inschrijven open is.
  turnstileSiteKey: string | null;
};

// GET /api/garageverkoop/<jaar>/kaart: uitsluitend deze velden, nooit namen, e-mail, telefoon, opmerkingen of id's.
export type PublicMapLocation = {
  label: string;
  street: string;
  number: string;
  box: string | null;
  association: string;
  color: string | null;
  lat: number | null;
  lon: number | null;
  categories: string[];
};

export type GarageRegistrationRequest = {
  // Willekeurige UUID per formulier: twee keer verzenden = dezelfde inschrijving.
  submissionId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  street: string;
  houseNumber: string;
  box?: string | null;
  // Alleen als de verkoop elders is dan het woonadres.
  sale?: { street: string; houseNumber: string; box?: string | null } | null;
  categories?: string[];
  note?: string | null;
  // false = niet op de openbare kaart en flyer.
  publish: boolean;
  confirmations: { conditions: boolean; addressNotice: boolean; privacy: boolean };
  conditionsVersion: string;
  addressNoticeVersion?: string | null;
  source?: "website" | "qr";
  // "link" = de permanente garageverkooplink (/garageverkoop/inschrijven); andere waarden worden genegeerd.
  sourceDetail?: GarageSourceDetail;
  turnstileToken: string;
  // Verborgen lokveld voor bots; moet leeg blijven.
  website?: string;
};

export type GarageRegistrationResponse = {
  reference: string;
  // true = de wijk wordt nog nagekeken.
  review: boolean;
  association: { id: string; name: string } | null;
};

// POST /api/garageverkoop/<jaar>/intrekken: antwoord altijd gelijk.
export type WithdrawRequest = { reference: string; email: string };
export type WithdrawResponse = { ok: true; message: string };
