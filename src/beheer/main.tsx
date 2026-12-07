import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/cormorant-garamond/700.css";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "./beheer.css";
import "./garage/garage-beheer.css";
import { App } from "./Dashboard";
import { startApp } from "./app";

// Installeerbare app "Wijkbeheer": vóór het eerste scherm, zodat het installatievenster van de browser niet gemist wordt.
startApp();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
