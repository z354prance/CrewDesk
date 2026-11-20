# CrewDesk on Kubernetes

`crewdesk.yaml` runs CrewDesk as **one copy with its own lasting disk**. If its node fails, Kubernetes starts it on
another node and re-attaches the disk; people see a gap of about a minute. Updates work the same way: the old copy
stops, then the new one starts.

CrewDesk is one program with one SQLite database, so it must never run as two copies at once. Keep `replicas: 1`.

## Use it
1. Build the image from the `Dockerfile` in this repository and push it to your registry.
2. In `crewdesk.yaml`, change the three places marked `CHANGE`: the image, the disk size and the host name.
3. Add your cluster's HTTPS settings to the Ingress, and the annotations your ingress controller needs for long-lived
   connections and large uploads (the file lists them for ingress-nginx).
4. `kubectl apply -n <namespace> -f crewdesk.yaml`
5. Open the address and create the first admin account. Then set the time zone and the rest under **Health › Server
   settings**. Nothing else has to be given to the cluster.

## What the cluster must provide
- A storage class with real disk volumes (block storage, `ReadWriteOnce`). SQLite is unreliable on network file shares.
- Two volumes: `data` and a small `keys` one for the encryption key (Storage & backups › Encryption). Keeping them apart
  means a copy of the data volume alone can't open encrypted copies. Back up `keys` separately, or keep the recovery key.
- An ingress that ends HTTPS and passes the original `Host` header and `X-Forwarded-For` / `X-Forwarded-Proto`.
- A way to copy the disk, or the nightly backups on it, somewhere else. CrewDesk's own backups live on the same disk;
  an admin can also turn on the off-site copy to Nextcloud under Storage & backups.

## Everyday
- Update: push a new image and change the image tag, or `kubectl rollout restart statefulset/crewdesk`.
- Log: `kubectl logs statefulset/crewdesk -f`
- A copy that never starts (a wrong image name, say) is not replaced when you fix the file: a StatefulSet waits for it
  to become ready first. Apply the fix, then `kubectl delete pod crewdesk-0`.
- Locked out of every admin account: `kubectl exec -it crewdesk-0 -- node server/recover-admin.js <username>`
- Restore a backup: scale to 0, put the files back on the disk as DEPLOY.md describes, scale to 1.

## Trying it on one machine
`test/keycloak.yaml` is a throwaway Keycloak for testing single sign-on. The scripts that create a test cluster with
k3d, load CrewDesk and Keycloak into it and run the checks are kept outside this repository (`tools/36-k8s-test.bat`).
A one-machine cluster can't show the disk following CrewDesk to another node; that needs a real cluster.
