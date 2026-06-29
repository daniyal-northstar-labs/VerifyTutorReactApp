import { Routes, Route, Navigate } from "react-router-dom";
import TutorVerification from "./pages/TutorVerification";

export default function App() {
  return (
    <Routes>
      {/* Route that reads tutorId from route parameters */}
      <Route path="/verify/:tutorId" element={<TutorVerification />} />
      
      {/* Route that reads tutorId from query string (?tutorId=...) */}
      <Route path="/verify" element={<TutorVerification />} />
      
      {/* Fallback / redirect to verify input box */}
      <Route path="/" element={<Navigate to="/verify" replace />} />
      <Route path="*" element={<Navigate to="/verify" replace />} />
    </Routes>
  );
}
