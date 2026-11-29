"use client";

import type { CiCompany } from "../../../lib/competitive-intelligence/types";
import { repeatedProposals, type CiProfileReviewGroup } from "../../../lib/competitive-intelligence/profile-review-queue";
import { ProfileReview } from "./profile-review";
import { CandidateSetReview } from "./candidate-review";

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
  const repeats = repeatedProposals(reviews);
  return (
    <div className="ci-review-list">
      {reviews.map((review, index) => {
        const position = { index: index + 1, total: reviews.length };
        const key = `${review.kind}:${review.source.id}`;
        switch (review.kind) {
          case "scan":
          case "proposal":
            return <ProfileReview key={key} company={company} review={review} position={position} repeats={repeats} />;
          case "event":
          case "signal":
            return <CandidateSetReview key={key} company={company} review={review} position={position} />;
        }
      })}
    </div>
  );
}
