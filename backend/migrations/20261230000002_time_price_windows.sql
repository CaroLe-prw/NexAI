ALTER TABLE base_model_time_prices
    ADD COLUMN start_times TIME[],
    ADD COLUMN end_times   TIME[];

UPDATE base_model_time_prices
SET start_times = ARRAY[start_time], end_times = ARRAY[end_time];

ALTER TABLE base_model_time_prices
    ALTER COLUMN start_times SET NOT NULL,
    ALTER COLUMN end_times   SET NOT NULL,
    ADD CONSTRAINT base_model_time_prices_windows_check
        CHECK (cardinality(start_times) BETWEEN 1 AND 8
               AND cardinality(start_times) = cardinality(end_times)
               AND array_position(start_times, NULL) IS NULL
               AND array_position(end_times, NULL) IS NULL);

COMMENT ON COLUMN base_model_time_prices.start_times IS '各时间段的开始时间（含），与 end_times 按位置一一对应，计费以此为准';
COMMENT ON COLUMN base_model_time_prices.end_times   IS '各时间段的结束时间（不含），小于开始时间表示跨零点，24:00 表示当天结束';
COMMENT ON COLUMN base_model_time_prices.start_time  IS '第一个时间段的开始时间，仅为兼容旧版本保留';
COMMENT ON COLUMN base_model_time_prices.end_time    IS '第一个时间段的结束时间，仅为兼容旧版本保留';
