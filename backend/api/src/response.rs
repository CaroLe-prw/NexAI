use axum::{
    Json,
    extract::rejection::JsonRejection,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;

#[derive(Serialize)]
struct Envelope<T: Serialize> {
    code: u32,
    message: &'static str,
    data: Option<T>,
}

pub struct ApiResponse<T> {
    status: StatusCode,
    data: T,
}

impl<T: Serialize> ApiResponse<T> {
    pub fn ok(data: T) -> Self {
        Self {
            status: StatusCode::OK,
            data,
        }
    }

    pub fn created(data: T) -> Self {
        Self {
            status: StatusCode::CREATED,
            data,
        }
    }
}

impl<T: Serialize> IntoResponse for ApiResponse<T> {
    fn into_response(self) -> Response {
        let body = Envelope {
            code: 0,
            message: "ok",
            data: Some(self.data),
        };
        (self.status, Json(body)).into_response()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApiError {
    InvalidEmail,
    EmailTaken,
    InvalidPasswordLength,
    InvalidCredentials,
    AccountDisabled,
    CatalogSyncRunning,
    CatalogSyncFailed,
    TagExists,
    TagNotFound,
    TagInvalid,
    ModelExists,
    ModelNotFound,
    ModelInvalid,
    ModelHasListings,
    ModelTagNotFound,
    TimePriceNotFound,
    TimePriceInvalid,
    TimePriceOverlap,
    TimePriceTimezoneMismatch,
    BadRequest,
    Unauthorized,
    Forbidden,
    NotFound,
    TooManyRequests,
    Internal,
}

impl ApiError {
    pub fn code(self) -> u32 {
        match self {
            Self::InvalidEmail => 10001,
            Self::EmailTaken => 10002,
            Self::InvalidPasswordLength => 10003,
            Self::InvalidCredentials => 10004,
            Self::AccountDisabled => 10005,
            Self::CatalogSyncRunning => 20001,
            Self::CatalogSyncFailed => 20002,
            Self::TagExists => 30001,
            Self::TagNotFound => 30002,
            Self::TagInvalid => 30003,
            Self::ModelExists => 31001,
            Self::ModelNotFound => 31002,
            Self::ModelInvalid => 31003,
            Self::ModelHasListings => 31004,
            Self::ModelTagNotFound => 31005,
            Self::TimePriceNotFound => 32001,
            Self::TimePriceInvalid => 32002,
            Self::TimePriceOverlap => 32003,
            Self::TimePriceTimezoneMismatch => 32004,
            Self::BadRequest => 40000,
            Self::Unauthorized => 40100,
            Self::Forbidden => 40300,
            Self::NotFound => 40400,
            Self::TooManyRequests => 42900,
            Self::Internal => 50000,
        }
    }

    pub fn status(self) -> StatusCode {
        match self {
            Self::InvalidEmail
            | Self::InvalidPasswordLength
            | Self::TagInvalid
            | Self::ModelInvalid
            | Self::ModelTagNotFound
            | Self::TimePriceInvalid
            | Self::BadRequest => StatusCode::BAD_REQUEST,
            Self::InvalidCredentials | Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::AccountDisabled | Self::Forbidden => StatusCode::FORBIDDEN,
            Self::CatalogSyncRunning => StatusCode::CONFLICT,
            Self::CatalogSyncFailed => StatusCode::INTERNAL_SERVER_ERROR,
            Self::EmailTaken
            | Self::TagExists
            | Self::ModelExists
            | Self::ModelHasListings
            | Self::TimePriceOverlap
            | Self::TimePriceTimezoneMismatch => StatusCode::CONFLICT,
            Self::NotFound | Self::TagNotFound | Self::ModelNotFound | Self::TimePriceNotFound => {
                StatusCode::NOT_FOUND
            }
            Self::TooManyRequests => StatusCode::TOO_MANY_REQUESTS,
            Self::Internal => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    pub fn message(self) -> &'static str {
        match self {
            Self::InvalidEmail => "请输入有效的邮箱地址",
            Self::EmailTaken => "该邮箱已注册",
            Self::InvalidPasswordLength => "密码长度须为 8 至 128 个字符",
            Self::InvalidCredentials => "邮箱或密码错误",
            Self::AccountDisabled => "账号已被禁用，请联系管理员",
            Self::BadRequest => "请求参数格式错误",
            Self::Unauthorized => "未登录或登录已过期",
            Self::Forbidden => "没有权限执行该操作",
            Self::CatalogSyncRunning => "价格库正在同步中，请稍后再试",
            Self::CatalogSyncFailed => "价格库同步失败，请查看同步状态或稍后重试",
            Self::TagExists => "标签标识已存在",
            Self::TagNotFound => "标签不存在或已被删除",
            Self::TagInvalid => {
                "标签参数不合法：标识仅限小写字母、数字和连字符，名称 1-32 字，排序值 0-99999"
            }
            Self::ModelExists => "模型 ID 已存在",
            Self::ModelNotFound => "模型不存在或已被删除",
            Self::ModelInvalid => "模型参数不合法，请检查 ID、名称、价格与长上下文配置",
            Self::ModelHasListings => "该模型已有商户报价，无法删除，可先下架",
            Self::ModelTagNotFound => "绑定的能力标签不存在，请刷新后重试",
            Self::TimePriceNotFound => "分时时段不存在或已被删除",
            Self::TimePriceInvalid => {
                "分时时段参数不合法：名称 1-64 字，时间格式 HH:MM 且起止不同，时区有效，倍数 0.01x-10.00x"
            }
            Self::TimePriceOverlap => "与该模型已启用的其他时段重叠，请调整时间或先停用冲突时段",
            Self::TimePriceTimezoneMismatch => "同一模型的启用时段必须使用相同时区",
            Self::NotFound => "接口不存在",
            Self::TooManyRequests => "请求较多，请稍后重试",
            Self::Internal => "服务器繁忙，请稍后重试",
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body: Envelope<()> = Envelope {
            code: self.code(),
            message: self.message(),
            data: None,
        };
        (self.status(), Json(body)).into_response()
    }
}

impl From<JsonRejection> for ApiError {
    fn from(rejection: JsonRejection) -> Self {
        tracing::debug!(error = %rejection, "rejected request body");
        Self::BadRequest
    }
}

pub fn internal<E: std::fmt::Display>(context: &'static str) -> impl FnOnce(E) -> ApiError {
    move |error| {
        tracing::error!(%error, context, "internal error");
        ApiError::Internal
    }
}

pub async fn not_found() -> ApiError {
    ApiError::NotFound
}
