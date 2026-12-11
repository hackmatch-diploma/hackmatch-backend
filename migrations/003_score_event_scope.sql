ALTER TABLE evaluations
  ADD CONSTRAINT evaluations_event_submission_judge_key UNIQUE (event_id, submission_id, judge_id);

ALTER TABLE scores
  DROP CONSTRAINT scores_submission_id_judge_id_fkey,
  ADD CONSTRAINT scores_evaluation_event_fkey
    FOREIGN KEY (event_id, submission_id, judge_id)
    REFERENCES evaluations (event_id, submission_id, judge_id);
