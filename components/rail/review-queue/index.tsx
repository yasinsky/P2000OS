"use client";

import { useState } from "react";
import type { CiCompany } from "../../../lib/competitive-intelligence/types";
import { repeatedProposalDetails, type CiProfileReviewGroup, type SharedCopyDecisions } from "../../../lib/competitive-intelligence/profile-review-queue";
import { ProfileReview } from "./profile-review";
import { CandidateSetReview } from "./candidate-review";
import { SignalPageReview } from "./signal-page-review";

/**
 * The company page's review queue (plan section 2.3). The container picks a renderer
 * per group kind; each renderer keeps the shared Accept / Edit / Reject / Apply flow.
 */
export function CompanyProfileReviewQueue({
  company,
  reviews,
}: {
  company: CiCompany;
  reviews: CiProfileReviewGroup[];
}) {
  const { counts: repeats, keys: copyKeys } = repeatedProposalDetails(reviews);
  // A decision made once can be shared with the same proposal in the other sets; each set still applies on its own.
  const [shared, setShared] = useState<SharedCopyDecisions>({});
  // Several signal sets of one company are reviewed together, grouped by the page they came from.
  const signalReviews = reviews.filter((review): review is Extract<CiProfileReviewGroup, { kind: "signal" }> => review.kind === "signal");
  const groupSignals = signalReviews.length >= 2;
  const firstSignal = signalReviews[0];
  return (
    <div className="ci-review-list">
      {reviews.map((review, index) => {
        if (groupSignals && review.kind === "signal") {
          return review === firstSignal ? <SignalPageReview key="signals-by-page" company={company} reviews={signalReviews} /> : null;
        }
        const position = { index: index + 1, total: reviews.length };
        const key = `${review.kind}:${review.source.id}`;
        switch (review.kind) {
          case "scan":
          case "proposal":
            return <ProfileReview key={key} company={company} review={review} position={position} repeats={repeats} copyKeys={copyKeys} shared={shared} onShare={(key, choice) => setShared((state) => ({ ...state, [key]: choice }))} />;
          case "event":
          case "signal":
            return <CandidateSetReview key={key} company={company} review={review} position={position} />;
        }
      })}
    </div>
  );
}
