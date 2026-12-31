import { Routes, Route, useLocation } from "react-router-dom";
import HomePage from "./components/HomePage";
import ProductPage from "./pages/ProductPage";
import HowItWorksPage from "./pages/HowItWorksPage";
import IntegrationsPage from "./pages/IntegrationsPage";
import PricingPage from "./pages/PricingPage";
import FAQPage from "./pages/FAQPage";
import ContactPage from "./pages/ContactPage";
import AboutPage from "./pages/AboutPage";
import SecurityPage from "./pages/SecurityPage";
import DesignPartnersPage from "./pages/DesignPartnersPage";
import SchedulePage from "./pages/SchedulePage";
import PrivacyPage from "./pages/PrivacyPage";
import TermsPage from "./pages/TermsPage";
import NotFoundPage from "./pages/NotFoundPage";

export default function App() {
    const location = useLocation();

    return (
        <>
            <Routes location={location}>
                <Route path="/" element={<HomePage />} />
                <Route path="/product" element={<ProductPage />} />
                <Route path="/how-it-works" element={<HowItWorksPage />} />
                <Route path="/integrations" element={<IntegrationsPage />} />
                <Route path="/documentation" element={<ProductPage />} />
                <Route path="/pricing" element={<PricingPage />} />
                <Route path="/faq" element={<FAQPage />} />
                <Route path="/contact" element={<ContactPage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/security" element={<SecurityPage />} />
                <Route
                    path="/design-partners"
                    element={<DesignPartnersPage />}
                />
                <Route path="/schedule" element={<SchedulePage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route path="/changelog" element={<ProductPage />} />
                <Route path="*" element={<NotFoundPage />} />
            </Routes>
        </>
    );
}
