// De regel "Gepubliceerde foto's" in het Sinterklaasbeheer (apart van MediaPanel, dat pas laadt bij het openen).
import { useEffect, useState } from "react";
import { media } from "./mediaClient";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function PublishedPhotos() {
  const [text, setText] = useState("…");
  useEffect(() => {
    let live = true;
    media
      .count()
      .then((c) => {
        if (!live) return;
        if (!c.storage) setText("0 · foto-opslag nog niet geactiveerd");
        else if (!c.total) setText(`0 · het fotoalbum${c.year ? ` van ${c.year}` : ""} heeft nog geen foto's`);
        else setText(`${c.visible} van ${plural(c.total, "foto", "foto's")} · album ${c.albumPublished ? "gepubliceerd" : "verborgen"}`);
      })
      .catch(() => live && setText("–"));
    return () => {
      live = false;
    };
  }, []);
  return <>{text}</>;
}
