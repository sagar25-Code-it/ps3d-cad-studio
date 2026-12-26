import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { AccessPortal } from "./cloud/AccessPortal.js";
import { OAuthConsentPage } from "./cloud/OAuthConsentPage.js";
import { LearningCenter } from "./learning/LearningCenter.js";
import { CommandAuditPage } from "./audit/CommandAuditPage.js";
import { BrandProfilePage } from "./BrandProfilePage.js";
import { createGestureEngine } from "./gesture/engine.js";
import { registerGestureEngineFactory } from "./gesture/engine-registry.js";
import "./styles.css";

// Hand control: the browser entry is where the pure engine meets the app, so work mode is live in the app and absent in a server
// render (a test registers its own stub). The engine mirrors the camera image itself and the tracker hands it the image as it came,
// so the default mirrorX is right here; the work area in pixels is measured from the host each session.
registerGestureEngineFactory((settings) => createGestureEngine(settings));

const root = document.getElementById("root");
if (root === null) throw new Error("Application root is missing.");
const route = window.location.pathname.replace(/\/+$/u, "") || "/";
const page = route === "/access"
  ? <AccessPortal />
  : route === "/learn"
    ? <LearningCenter />
    : route === "/about"
      ? <BrandProfilePage />
    : route === "/command-audit"
      ? <CommandAuditPage />
    : route === "/oauth/consent"
      ? <OAuthConsentPage />
      : <App />;
createRoot(root).render(page);
