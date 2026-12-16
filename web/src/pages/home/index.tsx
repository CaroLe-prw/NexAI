import { DualValue } from "./dual-value"
import { Hero } from "./hero"
import { OnboardingCta } from "./onboarding-cta"

export function HomePage() {
  return (
    <>
      <Hero />
      <DualValue />
      <OnboardingCta />
    </>
  )
}
