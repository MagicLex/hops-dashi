export type ScoreState = 'live' | 'trial' | 'too_few';

export type ScoreReason = {
  text: string;
  // Signed points of chance: 0.12 is "12 points more likely".
  effect: number;
};

export type ScoreRow = {
  personId: string;
  recipe: string;
  state: ScoreState;
  // Null when there are too few cases to say anything.
  score: number | null;
  reasons: ScoreReason[];
  lastSeen: string | null;
  scoredAt: string;
  path: string;
};

export type ScorePage = {
  rows: ScoreRow[];
  skippedRows: number;
  next: string | null;
};

export type Settings = {
  address: string;
  token: string;
};
