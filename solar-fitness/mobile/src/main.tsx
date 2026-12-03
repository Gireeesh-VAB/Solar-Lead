import { createRoot } from "react-dom/client";
import { setupIonicReact } from "@ionic/react";

import App from "./App";

/* All styles, including Ionic's own (imported inside app.css in a low CSS
   layer, so the website's styles win where both style the same element). */
import "./styles/app.css";

setupIonicReact({ mode: "md" });

createRoot(document.getElementById("root")!).render(<App />);
