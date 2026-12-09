// Migration helper: run once in the source project's editor, never publish it.
// Reads properties and trigger metadata; creates one PRIVATE owner-only JSON file.
// Does not alter settings, triggers, business sheets, PMH inventory or deployments.
// Require the active Google user to equal the effective executing user. Anonymous
// web-app visitors cannot invoke this export. No secret data is returned or logged.
function vtddExportPmhMigration() {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) throw new Error('Run from the project editor as the signed-in owner.');
  var properties = PropertiesService.getScriptProperties().getProperties();
  var exported = {
    project: ScriptApp.getScriptId(),
    exportedAt: new Date().toISOString(),
    complete: true,
    properties: properties,
    triggers: ScriptApp.getProjectTriggers().map(function(trigger) {
      return {handler:trigger.getHandlerFunction(),eventType:String(trigger.getEventType()),source:String(trigger.getTriggerSource())};
    })
  };
  var file = DriveApp.createFile('VTDD_PMH_CONFIG_PRIVATE_' + Date.now() + '.json', JSON.stringify(exported), MimeType.PLAIN_TEXT);
  if (file.getSharingAccess() !== DriveApp.Access.PRIVATE) file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  console.log('VTDD_PMH_EXPORT_FILE_ID=' + file.getId());
  console.log('VTDD_PMH_EXPORT_PROPERTY_COUNT=' + Object.keys(properties).length);
}
