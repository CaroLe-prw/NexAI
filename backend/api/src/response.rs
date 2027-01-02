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
    OAuthProviderNotFound,
    OAuthProviderInvalid,
    OAuthSecretRequired,
    EmailNotConfigured,
    EmailCodeInvalid,
    ResetTokenInvalid,
    EmailSendFailed,
    EmailAuthFailed,
    EmailRejected,
    EmailServerUnreachable,
    CurrentPasswordInvalid,
    PasswordUnchanged,
    PasswordAttemptsExceeded,
    LoginLocked,
    PasswordNotSet,
    OAuthPendingInvalid,
    OAuthLinkExpired,
    OAuthLinkTaken,
    OAuthLinkExists,
    OAuthLinkNotFound,
    OAuthLastLogin,
    DisplayNameInvalid,
    ReferralCodeInvalid,
    ReferralNothingToTransfer,
    ReferralSettingsInvalid,
    GuestMarketClosed,
    LegalInvalid,
    PasswordAlreadySet,
    NoticeInvalid,
    NoticeNotFound,
    AdminGrantInvalid,
    AdminNotFound,
    AdminProtected,
    EmailSettingsInvalid,
    EmailPasswordRequired,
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
    ApiEndpointsInvalid,
    CustomMenuInvalid,
    SearchPriceInvalid,
    MerchantNotApproved,
    MerchantReadOnly,
    ChannelNotFound,
    ChannelInvalid,
    ChannelUrlInvalid,
    ChannelKeyRequired,
    ChannelMultiplierPending,
    ChannelMultiplierNotPending,
    ChannelTierExists,
    ChannelTierNotFound,
    ChannelTierInvalid,
    ChannelTierInUse,
    ChannelTierUnavailable,
    ChannelUpstreamAuthFailed,
    ChannelUpstreamUnreachable,
    ChannelUpstreamFailed,
    ChannelWebToolsUnsupported,
    ListingNotFound,
    ListingInvalid,
    ListingModelUnavailable,
    ListingModelTaken,
    ListingBanned,
    ListingNotBanned,
    ListingImagePriceInvalid,
    ListingImagePricePending,
    ListingTierMismatch,
    QualityRuleNotFound,
    QualityRuleInvalid,
    QualityRuleExists,
    ApiKeyNotFound,
    ApiKeyInvalid,
    ApiKeyRevoked,
    ApiKeyNotRevoked,
    ApiKeyLimitReached,
    ApiKeySecretUnavailable,
    ApiKeyChannelUnavailable,
    PaymentMethodExists,
    PaymentMethodNotFound,
    PaymentMethodInvalid,
    PaymentMethodInUse,
    WithdrawalMethodExists,
    WithdrawalMethodNotFound,
    WithdrawalMethodInvalid,
    WithdrawalMethodInUse,
    PaymentGatewayNotFound,
    PaymentGatewayInvalid,
    PaymentGatewayKeyInvalid,
    PaymentGatewayInUse,
    RechargeMethodUnavailable,
    RechargeAmountInvalid,
    RechargeOrderNotFound,
    RechargeOrderNotPending,
    RechargeOrderAlreadyPaid,
    RechargeOrderNotRefundable,
    RechargeRefundInvalid,
    PaymentNotConfigured,
    PaymentGatewayRequestFailed,
    WalletAdjustmentInvalid,
    WalletAdjustmentDuplicate,
    RedeemCodeNotFound,
    RedeemCodeUsed,
    RedeemCodeExpired,
    RedeemCodeVoided,
    RedeemLocked,
    RedeemBatchInvalid,
    RedeemCodeNotVoidable,
    WalletNotFound,
    WalletInsufficientBalance,
    UserNotFound,
    UserSelfModification,
    WithdrawalNotFound,
    WithdrawalInvalid,
    WithdrawalStatusConflict,
    WithdrawalMethodUnavailable,
    WithdrawalInsufficientBalance,
    WithdrawalReviewInvalid,
    BadRequest,
    Unauthorized,
    SecureExpired,
    SecureRequired,
    SecureRejected,
    Forbidden,
    ReadOnlyAccess,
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
            Self::OAuthProviderNotFound => 10006,
            Self::OAuthProviderInvalid => 10007,
            Self::OAuthSecretRequired => 10008,
            Self::EmailNotConfigured => 10009,
            Self::EmailCodeInvalid => 10010,
            Self::ResetTokenInvalid => 10011,
            Self::EmailSendFailed => 10012,
            Self::CurrentPasswordInvalid => 10013,
            Self::PasswordUnchanged => 10014,
            Self::PasswordAttemptsExceeded => 10015,
            Self::PasswordNotSet => 10016,
            Self::OAuthPendingInvalid => 10017,
            Self::EmailAuthFailed => 10018,
            Self::EmailRejected => 10019,
            Self::EmailServerUnreachable => 10020,
            Self::OAuthLinkExpired => 10021,
            Self::OAuthLinkTaken => 10022,
            Self::OAuthLinkExists => 10023,
            Self::OAuthLinkNotFound => 10024,
            Self::OAuthLastLogin => 10025,
            Self::DisplayNameInvalid => 10026,
            Self::LoginLocked => 10027,
            Self::ReferralCodeInvalid => 10028,
            Self::ReferralNothingToTransfer => 48001,
            Self::ReferralSettingsInvalid => 48002,
            Self::NoticeInvalid => 49001,
            Self::GuestMarketClosed => 30101,
            Self::LegalInvalid => 49101,
            Self::PasswordAlreadySet => 10029,
            Self::NoticeNotFound => 49002,
            Self::AdminGrantInvalid => 46010,
            Self::AdminNotFound => 46011,
            Self::AdminProtected => 46012,
            Self::EmailPasswordRequired => 34003,
            Self::EmailSettingsInvalid => 34002,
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
            Self::ApiEndpointsInvalid => 34101,
            Self::CustomMenuInvalid => 34201,
            Self::SearchPriceInvalid => 34301,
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
            Self::ChannelWebToolsUnsupported => 35111,
            Self::ChannelMultiplierPending => 35109,
            Self::ChannelMultiplierNotPending => 35110,
            Self::ListingNotFound => 36001,
            Self::ListingInvalid => 36002,
            Self::ListingModelUnavailable => 36003,
            Self::ListingModelTaken => 36004,
            Self::ListingBanned => 36005,
            Self::ListingNotBanned => 36006,
            Self::ListingImagePriceInvalid => 36007,
            Self::ListingImagePricePending => 36008,
            Self::ListingTierMismatch => 36009,
            Self::QualityRuleNotFound => 38001,
            Self::QualityRuleInvalid => 38002,
            Self::QualityRuleExists => 38003,
            Self::ApiKeyNotFound => 39001,
            Self::ApiKeyInvalid => 39002,
            Self::ApiKeyRevoked => 39003,
            Self::ApiKeyNotRevoked => 39004,
            Self::ApiKeyLimitReached => 39005,
            Self::ApiKeyChannelUnavailable => 39006,
            Self::ApiKeySecretUnavailable => 39007,
            Self::PaymentMethodExists => 41001,
            Self::PaymentMethodNotFound => 41002,
            Self::PaymentMethodInvalid => 41003,
            Self::PaymentMethodInUse => 41004,
            Self::WithdrawalMethodExists => 42001,
            Self::WithdrawalMethodNotFound => 42002,
            Self::WithdrawalMethodInvalid => 42003,
            Self::WithdrawalMethodInUse => 42004,
            Self::PaymentGatewayNotFound => 43001,
            Self::PaymentGatewayInvalid => 43002,
            Self::PaymentGatewayKeyInvalid => 43003,
            Self::PaymentGatewayInUse => 43004,
            Self::RechargeMethodUnavailable => 44001,
            Self::RechargeAmountInvalid => 44002,
            Self::RechargeOrderNotFound => 44003,
            Self::RechargeOrderNotPending => 44004,
            Self::RechargeOrderAlreadyPaid => 44007,
            Self::RechargeOrderNotRefundable => 44008,
            Self::RechargeRefundInvalid => 44009,
            Self::PaymentNotConfigured => 44005,
            Self::PaymentGatewayRequestFailed => 44006,
            Self::WalletAdjustmentInvalid => 45001,
            Self::WalletAdjustmentDuplicate => 45002,
            Self::WalletNotFound => 45003,
            Self::WalletInsufficientBalance => 45004,
            Self::RedeemCodeNotFound => 45101,
            Self::RedeemCodeUsed => 45102,
            Self::RedeemCodeExpired => 45103,
            Self::RedeemCodeVoided => 45104,
            Self::RedeemLocked => 45105,
            Self::RedeemBatchInvalid => 45106,
            Self::RedeemCodeNotVoidable => 45107,
            Self::UserNotFound => 46001,
            Self::UserSelfModification => 46002,
            Self::WithdrawalNotFound => 47001,
            Self::WithdrawalInvalid => 47002,
            Self::WithdrawalStatusConflict => 47003,
            Self::WithdrawalMethodUnavailable => 47004,
            Self::WithdrawalInsufficientBalance => 47005,
            Self::WithdrawalReviewInvalid => 47006,
            Self::BadRequest => 40000,
            Self::Unauthorized => 40100,
            Self::SecureExpired => 40110,
            Self::SecureRequired => 40111,
            Self::SecureRejected => 40112,
            Self::Forbidden => 40300,
            Self::ReadOnlyAccess => 40301,
            Self::NotFound => 40400,
            Self::TooManyRequests => 42900,
            Self::Internal => 50000,
        }
    }

    pub fn status(self) -> StatusCode {
        match self {
            Self::InvalidEmail
            | Self::InvalidPasswordLength
            | Self::OAuthProviderInvalid
            | Self::OAuthSecretRequired
            | Self::EmailNotConfigured
            | Self::EmailCodeInvalid
            | Self::ResetTokenInvalid
            | Self::CurrentPasswordInvalid
            | Self::PasswordUnchanged
            | Self::PasswordNotSet
            | Self::OAuthPendingInvalid
            | Self::OAuthLinkExpired
            | Self::DisplayNameInvalid
            | Self::ReferralCodeInvalid
            | Self::ReferralNothingToTransfer
            | Self::ReferralSettingsInvalid
            | Self::NoticeInvalid
            | Self::LegalInvalid
            | Self::PasswordAlreadySet
            | Self::AdminGrantInvalid
            | Self::EmailSettingsInvalid
            | Self::EmailPasswordRequired
            | Self::TagInvalid
            | Self::ModelInvalid
            | Self::ModelTagNotFound
            | Self::TimePriceInvalid
            | Self::MerchantInvalid
            | Self::MerchantSlugInvalid
            | Self::MerchantFeeInvalid
            | Self::MerchantReasonInvalid
            | Self::PlatformSettingsInvalid
            | Self::ApiEndpointsInvalid
            | Self::CustomMenuInvalid
            | Self::SearchPriceInvalid
            | Self::ChannelInvalid
            | Self::ChannelTierInvalid
            | Self::ChannelTierUnavailable
            | Self::ChannelUrlInvalid
            | Self::ChannelKeyRequired
            | Self::ListingInvalid
            | Self::ListingModelUnavailable
            | Self::ListingImagePriceInvalid
            | Self::ListingTierMismatch
            | Self::QualityRuleInvalid
            | Self::ApiKeyInvalid
            | Self::ApiKeyChannelUnavailable
            | Self::PaymentMethodInvalid
            | Self::WithdrawalMethodInvalid
            | Self::PaymentGatewayInvalid
            | Self::PaymentGatewayKeyInvalid
            | Self::RechargeMethodUnavailable
            | Self::RechargeAmountInvalid
            | Self::WalletAdjustmentInvalid
            | Self::RedeemBatchInvalid
            | Self::RechargeRefundInvalid
            | Self::WithdrawalInvalid
            | Self::WithdrawalMethodUnavailable
            | Self::WithdrawalReviewInvalid
            | Self::BadRequest => StatusCode::BAD_REQUEST,
            Self::InvalidCredentials
            | Self::Unauthorized
            | Self::SecureExpired
            | Self::SecureRequired
            | Self::SecureRejected => StatusCode::UNAUTHORIZED,
            Self::AccountDisabled
            | Self::Forbidden
            | Self::AdminProtected
            | Self::GuestMarketClosed
            | Self::ReadOnlyAccess
            | Self::MerchantNotApproved
            | Self::MerchantReadOnly => StatusCode::FORBIDDEN,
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
            | Self::ChannelMultiplierPending
            | Self::ChannelMultiplierNotPending
            | Self::ListingBanned
            | Self::ListingNotBanned
            | Self::ListingImagePricePending
            | Self::QualityRuleExists
            | Self::ApiKeyRevoked
            | Self::ApiKeyNotRevoked
            | Self::ApiKeyLimitReached
            | Self::ApiKeySecretUnavailable
            | Self::PaymentMethodExists
            | Self::PaymentMethodInUse
            | Self::WithdrawalMethodExists
            | Self::WithdrawalMethodInUse
            | Self::PaymentGatewayInUse
            | Self::RechargeOrderNotPending
            | Self::RechargeOrderAlreadyPaid
            | Self::WalletAdjustmentDuplicate
            | Self::RedeemCodeUsed
            | Self::RedeemCodeExpired
            | Self::RedeemCodeVoided
            | Self::RedeemCodeNotVoidable
            | Self::WalletInsufficientBalance
            | Self::RechargeOrderNotRefundable
            | Self::WithdrawalStatusConflict
            | Self::WithdrawalInsufficientBalance
            | Self::OAuthLinkTaken
            | Self::OAuthLinkExists
            | Self::OAuthLastLogin
            | Self::UserSelfModification => StatusCode::CONFLICT,
            Self::NotFound
            | Self::TagNotFound
            | Self::ModelNotFound
            | Self::TimePriceNotFound
            | Self::MerchantNotFound
            | Self::ChannelNotFound
            | Self::ChannelTierNotFound
            | Self::ListingNotFound
            | Self::QualityRuleNotFound
            | Self::ApiKeyNotFound
            | Self::PaymentMethodNotFound
            | Self::WithdrawalMethodNotFound
            | Self::PaymentGatewayNotFound
            | Self::RechargeOrderNotFound
            | Self::RedeemCodeNotFound
            | Self::OAuthProviderNotFound
            | Self::OAuthLinkNotFound
            | Self::WalletNotFound
            | Self::NoticeNotFound
            | Self::AdminNotFound
            | Self::WithdrawalNotFound
            | Self::UserNotFound => StatusCode::NOT_FOUND,
            Self::TooManyRequests
            | Self::PasswordAttemptsExceeded
            | Self::LoginLocked
            | Self::RedeemLocked => StatusCode::TOO_MANY_REQUESTS,
            Self::Internal
            | Self::PaymentNotConfigured
            | Self::ChannelUpstreamAuthFailed
            | Self::ChannelUpstreamUnreachable
            | Self::ChannelUpstreamFailed
            | Self::ChannelWebToolsUnsupported
            | Self::PaymentGatewayRequestFailed
            | Self::EmailSendFailed
            | Self::EmailAuthFailed
            | Self::EmailRejected
            | Self::EmailServerUnreachable => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    pub fn message(self) -> &'static str {
        match self {
            Self::InvalidEmail => "请输入有效的邮箱地址",
            Self::EmailTaken => "该邮箱已注册",
            Self::InvalidPasswordLength => "密码长度须为 8 至 128 个字符",
            Self::InvalidCredentials => "邮箱或密码错误",
            Self::AccountDisabled => "账号已被禁用，请联系管理员",
            Self::OAuthProviderNotFound => "该登录方式不存在或尚未启用",
            Self::OAuthProviderInvalid => {
                "参数不合法：Client ID 为 1-128 个字符，Client Secret 为 1-256 个字符；回调地址须为 https（仅本机地址可用 http），路径必须与该方式的回调路径一致"
            }
            Self::OAuthSecretRequired => "首次配置必须填写 Client Secret",
            Self::EmailNotConfigured => "邮件服务未启用，暂不支持该操作",
            Self::EmailCodeInvalid => "验证码错误或已过期，请重新获取",
            Self::CurrentPasswordInvalid => "当前密码不正确",
            Self::RedeemCodeNotFound => "兑换码不正确，请检查后重新输入",
            Self::RedeemCodeUsed => "该兑换码已被使用",
            Self::RedeemCodeExpired => "该兑换码已过期",
            Self::RedeemCodeVoided => "该兑换码已作废，请联系发码方",
            Self::RedeemLocked => "输错次数过多，请 15 分钟后再试",
            Self::RedeemBatchInvalid => {
                "兑换码参数不合法：面额 0.01-10000 美元且精确到分，数量 1-500，备注不超过 100 字，过期时间须晚于现在且不超过 10 年"
            }
            Self::RedeemCodeNotVoidable => "该兑换码已使用或已作废，不能再作废",
            Self::LoginLocked => "密码错误次数过多，请 15 分钟后再试，或使用忘记密码",
            Self::PasswordUnchanged => "新密码不能与当前密码相同",
            Self::PasswordAttemptsExceeded => "密码错误次数过多，请 15 分钟后再试",
            Self::PasswordNotSet => "该账号尚未设置密码，请先到个人中心设置登录密码",
            Self::OAuthPendingInvalid => "登录信息已过期，请重新使用第三方登录",
            Self::OAuthLinkExpired => "绑定请求无效或已过期，请回到个人中心重新绑定",
            Self::OAuthLinkTaken => "该第三方账号已绑定到其他用户，请先在原账号解绑",
            Self::OAuthLinkExists => "你已绑定过该登录方式，请先解绑再绑定新的账号",
            Self::OAuthLinkNotFound => "绑定记录不存在或已解绑",
            Self::OAuthLastLogin => "这是你唯一的登录方式，请先设置密码再解绑",
            Self::ReferralCodeInvalid => "邀请码无效，请核对，或清空后继续注册",
            Self::ReferralNothingToTransfer => "暂无可转入余额的返利额度",
            Self::ReferralSettingsInvalid => {
                "邀请返利配置不合法：比例 0%-100%，冻结期 0-8760 小时，有效期 0-3650 天，单人上限 0-1000000 美元"
            }
            Self::NoticeInvalid => {
                "通知内容不合法：标题 1-100 字且不换行，内容 1-5000 字，结束时间须晚于开始时间"
            }
            Self::AdminGrantInvalid => "普通管理员至少需要勾选一个有效模块",
            Self::AdminNotFound => "该用户不是管理员",
            Self::AdminProtected => "对方是管理员，只有超级管理员可以操作",
            Self::LegalInvalid => "协议内容需为 1-50000 字，且不能留有【待填写】等未完成的标记",
            Self::GuestMarketClosed => "模型广场需要登录后查看",
            Self::PasswordAlreadySet => "账号已有密码，请使用修改密码",
            Self::NoticeNotFound => "通知不存在或已删除",
            Self::DisplayNameInvalid => "显示名称最多 50 个字符，且不能包含换行等控制字符",
            Self::ResetTokenInvalid => "重置链接无效或已过期，请重新申请",
            Self::EmailSendFailed => "邮件发送失败，请稍后重试或联系管理员",
            Self::EmailAuthFailed => "SMTP 登录失败，请检查用户名和密码（授权码）",
            Self::EmailRejected => {
                "邮件服务器拒绝发送，请检查发件人邮箱的域名是否已验证，以及收件地址是否有效"
            }
            Self::EmailServerUnreachable => {
                "无法连接 SMTP 服务器，请检查地址、端口和加密方式，或服务器是否封锁了该端口"
            }
            Self::EmailSettingsInvalid => {
                "邮件配置不合法：请填好 SMTP 主机、端口、加密方式、账号、发件地址与站点地址，有效期须为 1-1440 分钟"
            }
            Self::EmailPasswordRequired => "首次配置必须填写 SMTP 密码",
            Self::BadRequest => "请求参数格式错误",
            Self::QualityRuleNotFound => "质量检测规则不存在或已被删除",
            Self::QualityRuleInvalid => {
                "质量检测规则不合法：请选择题型、1-20 个不重复且存在的标准模型，思考程度须为 none / minimal / low / medium / high / xhigh，检查间隔须为 1 ~ 1440 分钟"
            }
            Self::QualityRuleExists => "该题型在所选分组下已有规则，请直接编辑",
            Self::ApiKeyNotFound => "API 密钥不存在或已被删除",
            Self::ApiKeyInvalid => {
                "API 密钥参数不合法：请检查名称（1-64 字）、额度、模型白名单、IP 黑白名单、过期时间与路由配置"
            }
            Self::ApiKeyRevoked => "该 API 密钥已吊销，无法再修改或启用",
            Self::ApiKeyNotRevoked => "只能删除已吊销的 API 密钥，请先吊销",
            Self::ApiKeySecretUnavailable => "该密钥创建时未保存完整内容，无法复制，请新建密钥替换",
            Self::ApiKeyLimitReached => "API 密钥数量已达上限，请先删除不再使用的密钥",
            Self::ApiKeyChannelUnavailable => "绑定的线路不存在或已不可用，请重新选择",
            Self::PaymentMethodExists => "该充值方式编码已存在，请更换",
            Self::PaymentMethodNotFound => "充值方式不存在或已被删除",
            Self::PaymentMethodInUse => "该充值方式已有充值订单，无法删除，可改为停用",
            Self::WithdrawalMethodExists => "该提现方式编码已存在，请更换",
            Self::WithdrawalMethodNotFound => "提现方式不存在或已被删除",
            Self::WithdrawalMethodInvalid => {
                "提现方式参数不合法：编码为小写字母开头的 2-32 位小写字母、数字或下划线，名称 1-40 字，币种为 CNY / USD / USDT，汇率大于 0，手续费 0%-100%，限额大于 0 且最高不低于最低；收款字段 1-20 个，键名不可重复，展示名 1-32 字，提示不超过 100 字"
            }
            Self::WithdrawalMethodInUse => "该提现方式已有提现记录，无法删除，可改为停用",
            Self::PaymentGatewayNotFound => "支付网关不存在或已被删除",
            Self::PaymentGatewayInvalid => {
                "支付网关参数不合法：名称 1-40 字，接口地址为不含查询参数的 http(s) 根地址，异步通知地址与同步跳转地址为完整的 http(s) URL，均不能包含账号密码，商户 ID 1-64 位且不含空白，签名方式为 MD5 或 RSA（EPUSDT 网关固定使用 HMAC-SHA256）"
            }
            Self::PaymentGatewayKeyInvalid => {
                "支付网关密钥不合法：MD5 密钥为 8-128 位且不含空白；RSA 需填写有效的商户私钥与平台公钥（PEM 或 base64）；新建或切换签名方式时必须填写密钥"
            }
            Self::PaymentGatewayInUse => "该支付网关已被充值方式或订单引用，无法删除，可改为停用",
            Self::RechargeMethodUnavailable => "所选充值方式不存在或暂不可用，请刷新后重试",
            Self::RechargeAmountInvalid => {
                "充值金额不合法：支付金额须精确到分，且扣除手续费后的到账金额需在该方式的单笔限额内"
            }
            Self::RechargeOrderNotFound => "充值订单不存在",
            Self::RechargeOrderNotPending => "该订单已不是待支付状态，无法执行此操作",
            Self::RechargeOrderAlreadyPaid => "该订单已支付成功并已入账，无需重复操作",
            Self::RechargeOrderNotRefundable => "只有已支付的充值订单才能标记退款",
            Self::RechargeRefundInvalid => "退款原因需为 4-200 个字",
            Self::PaymentGatewayRequestFailed => "支付网关下单失败，请稍后重试或更换支付方式",
            Self::WalletAdjustmentInvalid => {
                "调账参数不合法：金额须为非 0 的整数微美元，关联单号 1-64 个字符，调账原因 4-200 个字"
            }
            Self::WalletAdjustmentDuplicate => "该钱包已存在相同关联单号的调账记录，请勿重复记账",
            Self::WalletNotFound => "该用户没有对应的钱包（商户钱包需商户审核通过后才会创建）",
            Self::WalletInsufficientBalance => "扣减后钱包余额将小于 0，无法执行扣款调账",
            Self::UserNotFound => "用户不存在",
            Self::UserSelfModification => "不能对自己的账号执行该操作",
            Self::WithdrawalNotFound => "提现申请不存在",
            Self::WithdrawalInvalid => {
                "提现参数不合法：金额须精确到分并在该方式的单笔限额内，扣除手续费后的到账金额须大于 0，收款账户的必填项不能为空且每项不超过 200 字"
            }
            Self::WithdrawalStatusConflict => {
                "该提现申请的状态已变化，无法执行此操作，请刷新后重试"
            }
            Self::WithdrawalMethodUnavailable => "所选提现方式不存在或已停用，请刷新后重试",
            Self::WithdrawalInsufficientBalance => "可提现余额不足",
            Self::WithdrawalReviewInvalid => {
                "审核参数不合法：驳回原因需为 4-200 个字，打款流水号不超过 128 个字符"
            }
            Self::PaymentNotConfigured => {
                "该支付网关未配置异步通知地址或同步跳转地址，暂时无法充值，请联系管理员"
            }
            Self::PaymentMethodInvalid => {
                "充值方式参数不合法：编码为小写字母开头的 2-32 位小写字母、数字或下划线，名称 1-40 字，说明不超过 200 字，币种为 CNY / USD / USDT，汇率大于 0，手续费 0%-100%，限额大于 0 且最高不低于最低，排序值 0-99999；关联支付网关时须同时选择该网关支持的通道与币种（标准易支付：支付宝 / 微信 / QQ 钱包且币种为 CNY；EPUSDT：auto 或 币种.网络 如 usdt.tron，币种 CNY / USD / USDT）"
            }
            Self::Unauthorized => "未登录或登录已过期",
            Self::SecureExpired => "安全连接已过期，请刷新页面重试",
            Self::SecureRequired => "请求未加密，请刷新页面重试",
            Self::SecureRejected => "请求校验未通过，请刷新页面重试",
            Self::Forbidden => "没有权限执行该操作",
            Self::ReadOnlyAccess => "只读访问，不能修改",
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
                "分时时段参数不合法：名称 1-64 字，时间段 1-8 个，时间格式 HH:MM 且起止不同，至少选择一天，时区有效，倍数 0.01x-10.00x"
            }
            Self::TimePriceOverlap => {
                "时间段之间互相重叠，或与该模型同一天已启用的其他时段重叠，请调整时间或先停用冲突时段"
            }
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
            Self::CustomMenuInvalid => {
                "自定义菜单不合法：最多 20 项，名称 1-20 字，地址须以 https:// 开头且不超过 500 字符，图标须为不超过 20 KB 的 SVG"
            }
            Self::ApiEndpointsInvalid => {
                "API 端点不合法：最多 10 条，名称 1-20 字且不能重复，地址须以 https:// 开头，只填域名、不带路径，且不能重复"
            }
            Self::SearchPriceInvalid => "搜索价格需在 $0-$100 之间",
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
            Self::ChannelMultiplierPending => "上一次涨价还未生效，生效前只能降低倍率",
            Self::ChannelMultiplierNotPending => "没有等待生效的倍率调整，可能已经生效，请刷新查看",
            Self::ChannelTierExists => "该厂商下已存在同名渠道类型",
            Self::ChannelTierNotFound => "渠道类型不存在或已被删除",
            Self::ChannelTierInvalid => {
                "渠道类型参数不合法：模型厂商和标识需为 1-32 字，说明不超过 200 字，排序值 0-99999"
            }
            Self::ChannelTierInUse => "该渠道类型已被商户渠道使用，无法删除，可改为停用",
            Self::ChannelTierUnavailable => "请选择有效的渠道类型（所选类型不存在或已停用）",
            Self::ChannelUpstreamAuthFailed => "上游鉴权失败，请检查 API Key 是否正确或已过期",
            Self::ChannelUpstreamUnreachable => "无法连接上游接口，请检查接口地址或稍后重试",
            Self::ChannelWebToolsUnsupported => {
                "上游不支持 DeepSeek 搜索和抓取接口，请关闭这个开关后再保存"
            }
            Self::ChannelUpstreamFailed => "上游返回异常，未能读取模型列表",
            Self::ListingNotFound => "模型报价不存在或已被删除",
            Self::ListingInvalid => {
                "模型报价参数不合法：倍率 0.001x-5.00x，上游模型名 1-128 字且不含空白，同一渠道不能重复上架同一模型"
            }
            Self::ListingModelUnavailable => "所选标准模型不存在或已停用，请刷新后重试",
            Self::ListingModelTaken => "该渠道已上架此模型",
            Self::ListingBanned => "该报价已被平台下架，无法修改",
            Self::ListingNotBanned => "该报价未被平台下架，无需解除",
            Self::ListingImagePriceInvalid => {
                "请为生图模型至少填写一档每张价格，价格须大于 0 且不超过 1000 美元"
            }
            Self::ListingImagePricePending => "上一次图片涨价还未生效，生效前只能降低价格",
            Self::ListingTierMismatch => {
                "Image 分组的渠道类型只能上架生图模型，其他渠道类型只能上架非生图模型"
            }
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
