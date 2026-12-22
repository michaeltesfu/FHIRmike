/* Presentation controls for the link displayed by the existing sharing flow. */
document.addEventListener("DOMContentLoaded", function () {
  var label = document.getElementById("share-link-label");
  var link = document.getElementById("share-link");
  var actions = document.getElementById("share-link-actions");
  var copy = document.getElementById("copy-share-link");
  var open = document.getElementById("open-shared-report");
  var feedback = document.getElementById("copy-share-feedback");
  if (!label || !link || !actions || !copy || !open || !feedback) return;

  function updateActions() {
    if (status) {
      var message = status.textContent;
      var formatted = message;
      if (message === "Building the approved FHIR document…") formatted = "Preparing the approved report…";
      if (message === "Creating the encrypted link on the demonstration hosting service…") formatted = "Creating the share link…";
      if (message.startsWith("Encrypted report uploaded. This link expires ")) {
        formatted = "Share link created. Configured expiry " + message.slice("Encrypted report uploaded. This link expires ".length);
      }
      if (formatted !== message) status.textContent = formatted;
    }
    var disabled = status && status.textContent === "The share link has been disabled.";
    var available = !disabled && !label.hidden && !!link.value;
    actions.hidden = !available;
    if (available) open.setAttribute("href", link.value);
    else {
      open.removeAttribute("href");
      feedback.textContent = "";
    }
  }

  copy.addEventListener("click", function () {
    if (label.hidden || !link.value) return;
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      link.focus();
      link.select();
      feedback.textContent = "Link selected. Use your device’s copy command.";
      return;
    }
    navigator.clipboard.writeText(link.value).then(function () {
      feedback.textContent = "Share link copied.";
    }).catch(function () {
      link.focus();
      link.select();
      feedback.textContent = "Link selected. Use your device’s copy command.";
    });
  });
  open.addEventListener("click", function (event) {
    if (label.hidden || !link.value) {
      event.preventDefault();
      updateActions();
      return;
    }
    open.setAttribute("href", link.value);
  });

  new MutationObserver(updateActions).observe(label, {attributes: true, attributeFilter: ["hidden"]});
  var status = document.getElementById("share-status");
  if (status) new MutationObserver(updateActions).observe(status, {childList: true, characterData: true, subtree: true});
  updateActions();
});
