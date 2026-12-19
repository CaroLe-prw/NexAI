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
    MerchantNotFound,
    MerchantInvalid,
    MerchantSlugInvalid,
    MerchantSlugTaken,
    MerchantFeeInvalid,
    MerchantReasonInvalid,
    MerchantStatusConflict,
    MerchantAlreadyActive,
    PlatformSettingsInvalid,
    MerchantNotApproved,
    MerchantReadOnly,
    ChannelNotFound,
    ChannelInvalid,
    ChannelUrlInvalid,
    ChannelKeyRequired,
    ChannelTierExists,
    ChannelTierNotFound,
    ChannelTierInvalid,
    ChannelTierInUse,
    ChannelTierUnavailable,
    ChannelUpstreamAuthFailed,
    ChannelUpstreamUnreachable,
    ChannelUpstreamFailed,
    ListingNotFound,
    ListingInvalid,
    ListingModelUnavailable,
    ListingModelTaken,
    ListingBanned,
    ListingNotBanned,
    QualityRuleNotFound,
    QualityRuleInvalid,
    QualityRuleExists,
    ApiKeyNotFound,
    ApiKeyInvalid,
    ApiKeyRevoked,
    ApiKeyNotRevoked,
    ApiKeyLimitReached,
    ApiKeyChannelUnavailable,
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
            Self::MerchantNotFound => 33001,
            Self::MerchantInvalid => 33002,
            Self::MerchantSlugInvalid => 33003,
            Self::MerchantSlugTaken => 33004,
            Self::MerchantFeeInvalid => 33005,
            Self::MerchantReasonInvalid => 33006,
            Self::MerchantStatusConflict => 33007,
            Self::MerchantAlreadyActive => 33008,
            Self::PlatformSettingsInvalid => 34001,
            Self::MerchantNotApproved => 35001,
            Self::MerchantReadOnly => 35002,
            Self::ChannelNotFound => 35101,
            Self::ChannelInvalid => 35102,
            Self::ChannelUrlInvalid => 35103,
            Self::ChannelKeyRequired => 35104,
            Self::ChannelTierExists => 37001,
            Self::ChannelTierNotFound => 37002,
            Self::ChannelTierInvalid => 37003,
            Self::ChannelTierInUse => 37004,
            Self::ChannelTierUnavailable => 37005,
            Self::ChannelUpstreamAuthFailed => 35106,
            Self::ChannelUpstreamUnreachable => 35107,
            Self::ChannelUpstreamFailed => 35108,
            Self::ListingNotFound => 36001,
            Self::ListingInvalid => 36002,
            Self::ListingModelUnavailable => 36003,
            Self::ListingModelTaken => 36004,
            Self::ListingBanned => 36005,
            Self::ListingNotBanned => 36006,
            Self::QualityRuleNotFound => 38001,
            Self::QualityRuleInvalid => 38002,
            Self::QualityRuleExists => 38003,
            Self::ApiKeyNotFound => 39001,
            Self::ApiKeyInvalid => 39002,
            Self::ApiKeyRevoked => 39003,
            Self::ApiKeyNotRevoked => 39004,
            Self::ApiKeyLimitReached => 39005,
            Self::ApiKeyChannelUnavailable => 39006,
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
            | Self::MerchantInvalid
            | Self::MerchantSlugInvalid
            | Self::MerchantFeeInvalid
            | Self::MerchantReasonInvalid
            | Self::PlatformSettingsInvalid
            | Self::ChannelInvalid
            | Self::ChannelTierInvalid
            | Self::ChannelTierUnavailable
            | Self::ChannelUrlInvalid
            | Self::ChannelKeyRequired
            | Self::ListingInvalid
            | Self::ListingModelUnavailable
            | Self::QualityRuleInvalid
            | Self::ApiKeyInvalid
            | Self::ApiKeyChannelUnavailable
            | Self::BadRequest => StatusCode::BAD_REQUEST,
            Self::InvalidCredentials | Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::AccountDisabled
            | Self::Forbidden
            | Self::MerchantNotApproved
            | Self::MerchantReadOnly => StatusCode::FORBIDDEN,
            Self::ChannelUpstreamAuthFailed
            | Self::ChannelUpstreamUnreachable
            | Self::ChannelUpstreamFailed => StatusCode::BAD_GATEWAY,
            Self::CatalogSyncRunning => StatusCode::CONFLICT,
            Self::CatalogSyncFailed => StatusCode::INTERNAL_SERVER_ERROR,
            Self::EmailTaken
            | Self::TagExists
            | Self::ModelExists
            | Self::ModelHasListings
            | Self::TimePriceOverlap
            | Self::TimePriceTimezoneMismatch
            | Self::MerchantSlugTaken
            | Self::MerchantStatusConflict
            | Self::MerchantAlreadyActive
            | Self::ChannelTierExists
            | Self::ChannelTierInUse
            | Self::ListingModelTaken
            | Self::ListingBanned
            | Self::ListingNotBanned
            | Self::QualityRuleExists
            | Self::ApiKeyRevoked
            | Self::ApiKeyNotRevoked
            | Self::ApiKeyLimitReached => StatusCode::CONFLICT,
            Self::NotFound
            | Self::TagNotFound
            | Self::ModelNotFound
            | Self::TimePriceNotFound
            | Self::MerchantNotFound
            | Self::ChannelNotFound
            | Self::ChannelTierNotFound
            | Self::ListingNotFound
            | Self::QualityRuleNotFound
            | Self::ApiKeyNotFound => StatusCode::NOT_FOUND,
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
            Self::QualityRuleNotFound => "质量检测规则不存在或已被删除",
            Self::QualityRuleInvalid => {
                "质量检测规则不合法：请选择题型、1-20 个不重复且存在的标准模型，思考程度须为 none / minimal / low / medium / high / xhigh"
            }
            Self::QualityRuleExists => "该题型在所选分组下已有规则，请直接编辑",
            Self::ApiKeyNotFound => "API 密钥不存在或已被删除",
            Self::ApiKeyInvalid => {
                "API 密钥参数不合法：请检查名称（1-64 字）、额度、模型白名单、IP 黑白名单、过期时间与路由配置"
            }
            Self::ApiKeyRevoked => "该 API 密钥已吊销，无法再修改或启用",
            Self::ApiKeyNotRevoked => "只能删除已吊销的 API 密钥，请先吊销",
            Self::ApiKeyLimitReached => "API 密钥数量已达上限，请先删除不再使用的密钥",
            Self::ApiKeyChannelUnavailable => "绑定的线路不存在或已不可用，请重新选择",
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
            Self::MerchantNotFound => "商户不存在或已被删除",
            Self::MerchantInvalid => {
                "入驻申请参数不合法：商户名称 2-40 字，简介 10-1000 字，联系邮箱需有效"
            }
            Self::MerchantSlugInvalid => {
                "调用前缀需为 3-32 位字母、数字或连字符（如 S001），且首尾不能为连字符"
            }
            Self::MerchantSlugTaken => "该调用前缀已被其他商户占用",
            Self::MerchantFeeInvalid => "平台抽成需在 0-10000 bps（0%-100%）之间",
            Self::MerchantReasonInvalid => "原因不能为空且不超过 200 字",
            Self::MerchantStatusConflict => "商户当前状态不允许该操作，请刷新后重试",
            Self::MerchantAlreadyActive => "商户已开通或已封禁，无法重新提交入驻申请",
            Self::PlatformSettingsInvalid => "平台抽成需在 0-10000 bps（0%-100%）之间",
            Self::MerchantNotApproved => "商户尚未通过入驻审核，暂不能配置渠道",
            Self::MerchantReadOnly => "商户已被封禁，渠道与报价仅可查看",
            Self::ChannelNotFound => "渠道不存在或已被删除",
            Self::ChannelInvalid => {
                "渠道参数不合法：协议为 OpenAI / Anthropic / Gemini，RPM 上限 1-1000000"
            }
            Self::ChannelUrlInvalid => {
                "接口地址需为 https 公网地址，不能包含账号密码、查询参数，且不能指向内网或本机"
            }
            Self::ChannelKeyRequired => "请填写有效的上游 API Key（8-512 个字符，不含空白）",
            Self::ChannelTierExists => "该厂商下已存在同名渠道类型",
            Self::ChannelTierNotFound => "渠道类型不存在或已被删除",
            Self::ChannelTierInvalid => {
                "渠道类型参数不合法：模型厂商和标识需为 1-32 字，说明不超过 200 字，排序值 0-99999"
            }
            Self::ChannelTierInUse => "该渠道类型已被商户渠道使用，无法删除，可改为停用",
            Self::ChannelTierUnavailable => "请选择有效的渠道类型（所选类型不存在或已停用）",
            Self::ChannelUpstreamAuthFailed => "上游鉴权失败，请检查 API Key 是否正确或已过期",
            Self::ChannelUpstreamUnreachable => "无法连接上游接口，请检查接口地址或稍后重试",
            Self::ChannelUpstreamFailed => "上游返回异常，未能读取模型列表",
            Self::ListingNotFound => "模型报价不存在或已被删除",
            Self::ListingInvalid => {
                "模型报价参数不合法：倍率 0.001x-5.00x，上游模型名 1-128 字且不含空白，同一渠道不能重复上架同一模型"
            }
            Self::ListingModelUnavailable => "所选标准模型不存在或已停用，请刷新后重试",
            Self::ListingModelTaken => "该渠道已上架此模型",
            Self::ListingBanned => "该报价已被平台下架，无法修改",
            Self::ListingNotBanned => "该报价未被平台下架，无需解除",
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
