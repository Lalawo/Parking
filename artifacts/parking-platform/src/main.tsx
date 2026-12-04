import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { setBaseUrl, setAuthTokenGetter } from "@workspace/api-client-react";
import { API_WRITE_EVENT, installAuthenticatedFetch } from "./lib/authenticated-fetch";
import { installWriteInvalidation } from "./query-client";

setBaseUrl(import.meta.env.VITE_API_BASE_URL ?? "");
setAuthTokenGetter(() => localStorage.getItem("parkos_token"));
// Many pages call fetch("/api/...") directly; attach the session token once here
// so every portal screen authenticates the same way as the generated API client.
installAuthenticatedFetch(import.meta.env.VITE_API_BASE_URL ?? "", () => localStorage.getItem("parkos_token"));
installWriteInvalidation(API_WRITE_EVENT);

createRoot(document.getElementById("root")!).render(<App />);
