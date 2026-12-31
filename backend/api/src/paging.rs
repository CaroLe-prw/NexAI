use crate::response::ApiError;

const MAX_PAGE: i64 = 1_000_000;

pub fn offset(page: Option<i64>, limit: i64) -> Result<i64, ApiError> {
    match page {
        None => Ok(0),
        Some(page @ 1..=MAX_PAGE) => Ok((page - 1) * limit),
        Some(_) => Err(ApiError::BadRequest),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_start_at_one() {
        assert_eq!(offset(None, 20), Ok(0));
        assert_eq!(offset(Some(1), 20), Ok(0));
        assert_eq!(offset(Some(3), 20), Ok(40));
        for bad in [0, -1, MAX_PAGE + 1] {
            assert_eq!(offset(Some(bad), 20), Err(ApiError::BadRequest));
        }
    }
}
