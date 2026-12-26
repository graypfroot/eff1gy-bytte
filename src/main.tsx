import "@fontsource-variable/nunito";
import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource/opendyslexic/400.css";
import "@fontsource/opendyslexic/700.css";
import { createRoot } from "react-dom/client";
import "../eff1gy/src/styles.css";
import "./bytte.css";
import { followAccent } from "../eff1gy/src/accent";
import { App } from "./App";

followAccent();

createRoot(document.getElementById("root")!).render(<App />);
