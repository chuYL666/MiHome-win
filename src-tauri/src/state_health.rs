use super::*;
use crate::health;

impl AppState {
    /// Read the signed-in account's Mi Health overview (sleep, heart rate,
    /// steps, blood oxygen, stress). The health SID is derived silently from
    /// the saved login, so no extra interaction is required.
    pub(crate) async fn health_overview(&self, days: u32) -> Result<health::HealthOverview> {
        let (cloud, epoch) = self.assistant_identity().await?;
        let credentials = Box::pin(self.assistant.saved_health(&cloud.credentials, epoch)).await?;
        if credentials.user_id != cloud.credentials.user_id {
            return Err(AppError::auth());
        }
        health::overview(&credentials, days).await
    }

    /// The newest body-composition record (with body fat / muscle etc.), used
    /// to fill the scale page when the latest weighing only reported weight.
    pub(crate) async fn health_body_latest(&self, days: u32) -> Result<Option<health::BodyRecord>> {
        let (cloud, epoch) = self.assistant_identity().await?;
        let credentials = Box::pin(self.assistant.saved_health(&cloud.credentials, epoch)).await?;
        if credentials.user_id != cloud.credentials.user_id {
            return Err(AppError::auth());
        }
        let records = health::body_records(&credentials, days).await?;
        Ok(records
            .into_iter()
            .find(|r| r.body_fat.is_some() || r.muscle.is_some()))
    }
}
